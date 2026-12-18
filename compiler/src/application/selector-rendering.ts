import selectorParser from 'postcss-selector-parser';
import {
  isClassSelector,
  isViewTransitionPseudo,
  mapScopeSelectors,
  serializeIdentifier
} from '../domain/css-syntax.js';
import type {
  ParsedAttributeCondition,
  ParsedCondition,
  ParsedSelectorNode
} from '../domain/parsed-stylesheet.js';
import type {
  ContextualRelationIdentity,
  ObservedRelationIdentity
} from '../domain/readable-name.js';
import type { OwnedTargetBinding } from '../domain/order-occurrences.js';
import type { DomWitness } from '../domain/selector-bindings.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import type { NameAllocatorPort } from './name-allocator.js';
import { ensureScopePath, type MutableScopeNode } from './scope-exports.js';

export function renderObservedCombinator(
  relation: ObservedRelationIdentity['relation']
): '' | '> ' | '+ ' | '~ ' {
  if (relation === 'child') {
    return '> ';
  }
  if (relation === 'adjacent') {
    return '+ ';
  }
  if (relation === 'general-sibling') {
    return '~ ';
  }
  return '';
}

export function canonicalAttributeCondition(condition: ParsedAttributeCondition): string {
  if (condition.operator === 'native') {
    return `native:${condition.selector}`;
  }
  const valuePart = condition.operator === '=' ? `=${condition.value}` : '';
  return `attribute:${serializeIdentifier(condition.attribute)}${valuePart}`;
}

export function renderAttributeCondition(condition: ParsedAttributeCondition): string {
  if (condition.operator === 'native') {
    return condition.selector;
  }
  if (condition.operator === null) {
    return `[${serializeIdentifier(condition.attribute)}]`;
  }
  const attribute = selectorParser.attribute({
    attribute: condition.attribute,
    operator: condition.operator,
    value: condition.value,
    quoteMark: '"',
    raws: { attribute: serializeIdentifier(condition.attribute) }
  });
  attribute.setValue(condition.value, { quoteMark: '"' });
  return attribute.toString();
}

export function simpleStateKey(states: readonly string[]): string {
  const key = states.join(':');
  return key === 'self' ? ':self' : key || 'self';
}

export function renderNodeQualifiers(
  node: ParsedSelectorNode,
  moduleId: string,
  nameAllocator: NameAllocatorPort,
  roots: Map<string, MutableScopeNode>,
  localMarkers?: Set<string>
) {
  const prefix = node.tagPrefix ?? '';
  const external = (node.externalQualifiers ?? []).join('');
  const attrs = node.attributes.map(renderAttributeCondition).join('');
  const states = node.states
    .map((state) => renderNativeSelector(`:${state}`, moduleId, nameAllocator, roots, localMarkers))
    .join('');
  // Observations on an anchor (including an external target's owner) must
  // stay on that node. Each group is required, its alternatives form a list.
  const observations = node.hasConditions
    .map(({ alternatives }) => {
      const branches = alternatives.map((observation) => {
        const selector = observation.observedClass
          ? `.${serializeIdentifier(observation.observedClass)}${observation.observedState ? `:${observation.observedState}` : ''}`
          : observation.observedResidual!;
        return (
          renderObservedCombinator(observation.relation) +
          renderNativeSelector(selector, moduleId, nameAllocator, roots, localMarkers)
        );
      });
      return `:has(${branches.join(',')})`;
    })
    .join('');
  const subjectSuffix = `${external}${attrs}${states}${observations}`;
  const tail = node.pseudoElement ? `::${node.pseudoElement}` : '';
  const pseudoSuffix = node.pseudoSubject
    ? renderNativeSelector(tail, moduleId, nameAllocator, roots, localMarkers)
    : tail;
  return { prefix, subjectSuffix, pseudoSuffix, suffix: subjectSuffix + pseudoSuffix };
}

export function bindScopeConditions(
  moduleId: string,
  nameAllocator: NameAllocatorPort,
  roots: Map<string, MutableScopeNode>
) {
  const bound = new Map<ParsedCondition, ParsedCondition>();
  function bind(condition: ParsedCondition): ParsedCondition {
    if (condition.kind !== 'scope') {
      return condition;
    }
    const previous = bound.get(condition);
    if (previous) {
      return previous;
    }
    const markers = new Set<string>();
    const renderedQuery = mapScopeSelectors(condition.query, (selector) =>
      renderNativeSelector(selector, moduleId, nameAllocator, roots, markers)
    );
    const result = {
      ...condition,
      renderedQuery,
      ...(markers.size ? { scopeModule: moduleId } : {})
    };
    bound.set(condition, result);
    return result;
  }
  return <T extends { conditions: readonly ParsedCondition[] }>(rule: T): T =>
    rule.conditions.some((c) => c.kind === 'scope')
      ? { ...rule, conditions: rule.conditions.map(bind) }
      : rule;
}

export function renderNativeSelector(
  source: string,
  moduleId: string,
  nameAllocator: NameAllocatorPort,
  roots: Map<string, MutableScopeNode>,
  localMarkers?: Set<string>
): string {
  const root = selectorParser().astSync(source);
  const rewrite = (nodes: readonly selectorParser.Node[], global: boolean): void => {
    for (const node of [...nodes]) {
      if (node.type === 'class' && !global && isClassSelector(node.toString())) {
        const marker = nameAllocator.createSourceMarker(moduleId, [node.value]);
        ensureScopePath(roots, [node.value]).sourceMarkers.set(marker, undefined);
        localMarkers?.add(marker);
        node.value = marker;
        continue;
      }
      if (node.type !== 'pseudo' || !node.nodes || isViewTransitionPseudo(node.value)) {
        continue;
      }
      if (node.value === ':global' && node.nodes.length === 1) {
        const selector = node.nodes[0]!;
        rewrite(selector.nodes, true);
        node.replaceWith(...[...selector.nodes]);
        continue;
      }
      for (const child of node.nodes) {
        rewrite(child.nodes, global || node.value === ':global');
      }
    }
  };
  for (const branch of root.nodes) {
    rewrite(branch.nodes, false);
  }
  return root.toString();
}

function bindRelationSource(
  { roots, nameAllocator, moduleId }: AtomicEmissionContext,
  path: readonly string[],
  sourceChain: readonly string[],
  identity?: ContextualRelationIdentity,
  position?: number
): string {
  // In a.b.a.c the second a cannot witness a[x] .b .c. Valid later
  // embeddings have their own markers and must not inherit the first role.
  const next = sourceChain.indexOf(path.at(-1)!, path.length);
  const excluded = next < 0 ? undefined : sourceChain.slice(0, next + 1);
  const marker =
    identity && position !== undefined
      ? nameAllocator.createContextMarker(identity, position, path)
      : nameAllocator.createSourceMarker(
          moduleId,
          path,
          identity?.condition,
          identity?.layer,
          excluded
        );
  ensureScopePath(roots, path).sourceMarkers.set(marker, excluded);
  return marker;
}

export function renderAnchorPrefix(
  input: AtomicEmissionContext,
  rule: OwnedTargetBinding['rule'],
  targetPath: readonly string[]
): string {
  const { moduleId, nameAllocator, roots } = input;
  // A bare external target makes even the final local class a source.
  const sourceChain = rule.externalTarget ? targetPath : targetPath.slice(0, -1);
  const parts: string[] = [];
  for (let index = 0; index < targetPath.length - 1; index += 1) {
    const path = targetPath.slice(0, index + 1);
    const marker = bindRelationSource(input, path, sourceChain);
    const node = rule.nodes[index]!;
    const { prefix, suffix } = renderNodeQualifiers(node, moduleId, nameAllocator, roots);
    const rel = renderRelationCombinator(rule.relations[index]!);
    parts.push(`${prefix}.${marker}${suffix}${rel ? ` ${rel} ` : ' '}`);
  }
  return parts.join('');
}

export function renderBoundRelation(
  input: AtomicEmissionContext,
  witnesses: readonly DomWitness[],
  identity: ContextualRelationIdentity,
  qualifiers: readonly { prefix: string; suffix: string }[],
  simpleSource = false
) {
  const targetMarker = input.nameAllocator.createTargetMarker(identity);
  const sourceChain = identity.targetPath.slice(0, -1);
  const selector = renderWitnessSelector(witnesses, ({ path }, index) => {
    const qualifier = qualifiers[index]!;
    if (index === witnesses.length - 1) {
      ensureScopePath(input.roots, path).classNames.add(targetMarker);
      return { ...qualifier, marker: targetMarker };
    }
    const marker = bindRelationSource(
      input,
      path,
      sourceChain,
      identity,
      index === 0 && simpleSource ? undefined : index
    );
    return { ...qualifier, marker };
  });
  return { selector, targetMarker };
}

export function renderWitnessSelector(
  witnesses: readonly DomWitness[],
  resolve: (
    witness: DomWitness,
    index: number
  ) => { prefix?: string; marker: string; suffix: string }
): string {
  return witnesses
    .map((witness, index) => {
      const { prefix = '', marker, suffix } = resolve(witness, index);
      const edge = witness.incoming && renderRelationCombinator(witness.incoming);
      const combinator = edge === null ? '' : edge ? ` ${edge} ` : ' ';
      return `${combinator}${prefix}${`.${marker}`.repeat(witness.classWeight)}${suffix}`;
    })
    .join('');
}

export function renderRelationCombinator(
  relation: ContextualRelationIdentity['relations'][number]
): '>' | '+' | '~' | '' {
  if (relation === 'child') {
    return '>';
  }
  if (relation === 'adjacent') {
    return '+';
  }
  if (relation === 'general-sibling') {
    return '~';
  }
  return '';
}
