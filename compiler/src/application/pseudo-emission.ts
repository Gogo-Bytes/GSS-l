import { getOwnershipPath } from '../domain/ownership-path.js';
import type { ParsedStyleRule } from '../domain/parsed-stylesheet.js';
import type { DescendantInstance } from '../domain/plan-descendant-conditions.js';
import { sameStringArray } from '../domain/plan-structural-relations.js';
import type {
  ContextualRelationIdentity,
  PureDeclarationIdentity
} from '../domain/readable-name.js';
import { isPseudoElementRule } from '../domain/rule-classification.js';
import { boundPredicates } from '../domain/selector-bindings.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import { ensureScopePath } from './scope-exports.js';
import { renderNodeQualifiers, renderWitnessSelector } from './selector-rendering.js';

export function emitPseudoRules(
  input: AtomicEmissionContext & {
    localRules: readonly ParsedStyleRule[];
    instances: readonly DescendantInstance<ParsedStyleRule>[];
  }
): void {
  for (const rule of input.localRules) {
    if (isPseudoElementRule(rule)) {
      ensureScopePath(input.roots, getOwnershipPath(rule.nodes));
    }
  }
  for (const instance of input.instances) {
    if (instance.declarations.length > 0) {
      emitPseudoInstance(input, instance);
    }
  }
}

function emitPseudoInstance(
  input: AtomicEmissionContext,
  instance: DescendantInstance<ParsedStyleRule>
): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  const { rule, targetPath, declarations, relationRank, witnesses } = instance;
  const wrappers = rule.conditions;
  const condition = ruleCondition(rule);
  const layer = rule.layer;
  const scope = ensureScopePath(roots, targetPath);

  if (witnesses.length > 1) {
    emitMultiWitnessPseudo(input, instance);
    return;
  }

  const node = rule.nodes.at(-1)!;
  const pseudoElement = node.pseudoElement!;
  const localMarkers = new Set<string>();
  const { prefix, suffix } = renderNodeQualifiers(
    { ...node, pseudoElement: null },
    moduleId,
    nameAllocator,
    roots,
    localMarkers
  );
  const hasExtraTests = Boolean(
    node.attributes.length > 0 || node.tagPrefix || node.externalQualifiers?.length
  );
  const state = hasExtraTests ? `compound:${prefix}|${suffix}` : node.states.join(':') || 'self';
  const stateMarkers = [...localMarkers];
  const classWeight = witnesses[0]!.classWeight;

  for (const declaration of declarations) {
    const write = declarationFor(declaration);
    if (!write) {
      continue;
    }
    const identity: PureDeclarationIdentity = {
      layer,
      condition,
      state,
      pseudoElement,
      ...(rule.extraClassWeight ? { classWeight } : {}),
      ...(stateMarkers.length > 0 ? { stateMarkers } : {}),
      ...moduleOrder.get(declaration, instance),
      ...write,
      ...(rule.nodes.length > 1
        ? { ownership: { moduleId, path: targetPath, specificity: rule.nodes.length } }
        : {})
    };
    const className = nameAllocator.createAtomicName(identity);
    scope.classNames.add(className);
    const fullSelector = `${prefix}${`.${className}`.repeat(classWeight)}${suffix}::${pseudoElement}`;
    rules.push({
      kind: state === 'self' ? 'pure-atom' : 'contextual-atom',
      identity,
      className,
      selector: selectorListBranch(rule, fullSelector),
      wrappers,
      layer,
      relationRank,
      source: declaration.source
    });
  }
}

function emitMultiWitnessPseudo(
  input: AtomicEmissionContext,
  instance: DescendantInstance<ParsedStyleRule>
): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  const { rule, targetPath, declarations, relationRank, witnesses } = instance;
  const wrappers = rule.conditions;
  const condition = ruleCondition(rule);
  const layer = rule.layer;
  const sourcePath = witnesses[0]!.path;
  const authoredPath = getOwnershipPath(rule.nodes);
  const renderedWitnesses = witnesses.map(({ nodeIndex }) =>
    renderNodeQualifiers(rule.nodes[nodeIndex]!, moduleId, nameAllocator, roots)
  );
  const relationIdentity: ContextualRelationIdentity = {
    moduleId,
    layer,
    condition,
    sourcePath,
    targetPath,
    relations: rule.relations.slice(instance.sourceIndex),
    witnessKey: [...boundPredicates(instance), `::${rule.nodes.at(-1)!.pseudoElement!}`].join('|'),
    ...(!sameStringArray(authoredPath, targetPath) ? { authoredPath } : {})
  };
  const targetMarker = nameAllocator.createTargetMarker(relationIdentity);
  const selector = renderWitnessSelector(witnesses, ({ path }, i) => {
    const marker =
      i === witnesses.length - 1
        ? targetMarker
        : nameAllocator.createContextMarker(relationIdentity, i, path);
    ensureScopePath(roots, path).classNames.add(marker);
    return {
      prefix: renderedWitnesses[i]!.prefix,
      marker,
      suffix: renderedWitnesses[i]!.suffix
    };
  });
  for (const declaration of declarations) {
    const write = declarationFor(declaration);
    if (!write) {
      continue;
    }
    rules.push({
      kind: 'contextual-atom',
      className: targetMarker,
      selector: selectorListBranch(rule, selector),
      wrappers,
      layer,
      relationRank,
      source: declaration.source,
      identity: {
        ...relationIdentity,
        ...moduleOrder.get(declaration, instance),
        ...write
      }
    });
  }
}
