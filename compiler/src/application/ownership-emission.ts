import { emitRelationDeclarations } from './structural-emission.js';
import { getOwnershipPath, selectorClassWeight } from '../domain/ownership-path.js';
import type { ParsedStyleRule } from '../domain/parsed-stylesheet.js';
import type { DescendantInstance } from '../domain/plan-descendant-conditions.js';
import type { PureDeclarationIdentity } from '../domain/readable-name.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import type { PlannedOwnershipGroup } from './ownership-planning.js';
import { bindClassMarker, ensureScopePath } from './scope-exports.js';
import {
  canonicalAttributeCondition,
  renderNodeQualifiers,
  renderWitnessSelector,
  simpleStateKey
} from './selector-rendering.js';

export function emitOwnershipRules(
  input: AtomicEmissionContext & {
    localRules: readonly ParsedStyleRule[];
    descendants?: readonly DescendantInstance<ParsedStyleRule>[];
    ownershipGroups: readonly PlannedOwnershipGroup[];
  }
): void {
  const { localRules, descendants, ownershipGroups } = input;
  if (descendants) {
    emitDescendantRules(input, localRules, descendants);
  }
  emitPureOwnershipGroups(input, ownershipGroups);
}

function emitDescendantRules(
  input: AtomicEmissionContext,
  localRules: readonly ParsedStyleRule[],
  descendants: readonly DescendantInstance<ParsedStyleRule>[]
): void {
  for (const rule of localRules) {
    ensureScopePath(input.roots, getOwnershipPath(rule.nodes));
  }
  for (const instance of descendants) {
    emitDescendantInstance(input, instance);
  }
}

function emitDescendantInstance(
  input: AtomicEmissionContext,
  instance: DescendantInstance<ParsedStyleRule>
): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  const { rule, targetPath, sourceIndex, witnesses, relationRank } = instance;
  if (witnesses.length > 1) {
    emitRelationDeclarations(input, instance);
    return;
  }
  const first = witnesses[0]!;
  const wrappers = rule.conditions;
  const condition = ruleCondition(rule);
  const layer = rule.layer;
  const firstNode = rule.nodes[first.nodeIndex]!;
  const { states } = firstNode;
  const localMarkers = new Set<string>();
  const firstRendered = renderNodeQualifiers(
    firstNode,
    moduleId,
    nameAllocator,
    roots,
    localMarkers
  );
  const scope = ensureScopePath(roots, targetPath);

  const stateMarkers = [...localMarkers];
  const subjectMarker =
    rule.nodes.length === 1 &&
    stateMarkers.length > 0 &&
    states.some((state) => state.startsWith('is('))
      ? bindClassMarker(roots, moduleId, nameAllocator, targetPath)
      : undefined;
  const stateKey = resolveSingleWitnessStateKey(firstNode, firstRendered);

  for (const declaration of instance.declarations) {
    const write = declarationFor(declaration);
    if (!write) {
      continue;
    }
    const identity: PureDeclarationIdentity = {
      layer,
      condition,
      state: stateKey,
      ...(first.classWeight > 1 ? { classWeight: first.classWeight } : {}),
      ...moduleOrder.get(declaration, instance),
      ...(stateMarkers.length > 0 ? { stateMarkers } : {}),
      ...write,
      ...(subjectMarker
        ? {
            ownership: {
              moduleId,
              path: getOwnershipPath(rule.nodes),
              specificity: rule.nodes.length
            }
          }
        : {})
    };
    const className = subjectMarker ?? nameAllocator.createAtomicName(identity);
    scope.classNames.add(className);
    const renderedSelector = renderWitnessSelector(witnesses, () => ({
      prefix: firstRendered.prefix,
      marker: className,
      suffix: firstRendered.suffix
    }));
    rules.push({
      kind: sourceIndex < 0 ? 'pure-atom' : 'contextual-atom',
      identity,
      className,
      selector: selectorListBranch(rule, renderedSelector),
      wrappers,
      layer,
      relationRank,
      source: declaration.source
    });
  }
}

function resolveSingleWitnessStateKey(
  firstNode: ParsedStyleRule['nodes'][number],
  firstRendered: { prefix: string; suffix: string }
): string {
  const { states, attributes } = firstNode;
  const attribute = attributes[0];
  const hasTagOrExternal = Boolean(firstNode.tagPrefix || firstNode.externalQualifiers?.length);
  if (hasTagOrExternal || (attribute && (attributes.length > 1 || states.length > 0))) {
    return `compound:${firstRendered.prefix}|${firstRendered.suffix}`;
  }
  if (attribute) {
    return canonicalAttributeCondition(attribute);
  }
  return simpleStateKey(states);
}

function emitPureOwnershipGroups(
  input: AtomicEmissionContext,
  ownershipGroups: readonly PlannedOwnershipGroup[]
): void {
  const { rules, declarationFor, nameAllocator, roots, moduleOrder } = input;
  for (const { wrappers, condition, layer, targets } of ownershipGroups) {
    for (const target of targets) {
      const scope = ensureScopePath(roots, target.path);
      for (const { rule, declaration } of target.occurrences) {
        const write = declarationFor(declaration);
        if (!write) {
          continue;
        }
        const classWeight = selectorClassWeight(rule);
        const identity: PureDeclarationIdentity = {
          layer,
          condition,
          state: 'self',
          ...(classWeight > 1 ? { classWeight } : {}),
          ...moduleOrder.get(declaration, { rule, targetPath: target.path }),
          ...write
        };
        const className = nameAllocator.createAtomicName(identity);
        scope.classNames.add(className);
        rules.push({
          kind: 'pure-atom',
          identity,
          className,
          selector: selectorListBranch(rule, `.${className}`.repeat(classWeight)),
          wrappers,
          layer,
          source: declaration.source
        });
      }
    }
  }
}
