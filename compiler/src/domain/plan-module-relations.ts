import type { OrderInstance, OwnedTargetBinding } from './order-occurrences.js';
import { getOwnershipPath, selectorClassWeight } from './ownership-path.js';
import type { ParsedStyleRule } from './parsed-stylesheet.js';
import { planDescendantConditions } from './plan-descendant-conditions.js';
import { planPseudoElementConditions } from './plan-pseudo-element-conditions.js';
import { planStructuralRelations } from './plan-structural-relations.js';
import {
  isAncestorAttributeRule,
  isAncestorStateRule,
  isCurrentAttributeRule,
  isCurrentStateRule,
  isObservedRule,
  isPureOwnershipRule,
  isStructuralRuntimeRule
} from './rule-classification.js';
import { bindDescendantConditions, bindStructuralRelations } from './selector-bindings.js';

export function planModuleRelations(
  localRules: readonly ParsedStyleRule[],
  semanticRules: readonly ParsedStyleRule[],
  orderedRules: ReadonlySet<ParsedStyleRule>
) {
  const ownershipRules = localRules.filter(isPureOwnershipRule);
  const hasRules = localRules.filter(isObservedRule);
  const contextualRules = localRules.filter(isStructuralRuntimeRule);
  const descendantRules = localRules.filter(
    (rule) =>
      !isObservedRule(rule) &&
      !rule.nodes.some((n) => n.pseudoElement !== null) &&
      rule.relations.every((r) => r === 'descendant') &&
      (isPureOwnershipRule(rule) ||
        isCurrentStateRule(rule) ||
        isCurrentAttributeRule(rule) ||
        isAncestorStateRule(rule) ||
        isAncestorAttributeRule(rule))
  );

  const hasDescendantConditions =
    descendantRules.some((rule) => orderedRules.has(rule)) ||
    contextualRules.length > 0 ||
    descendantRules.some((rule) => !isPureOwnershipRule(rule));

  const declaredPaths = semanticRules.flatMap(({ nodes }) => {
    const path = getOwnershipPath(nodes);
    return path.map((_, index) => path.slice(0, index + 1));
  });

  const plannedDescendants = hasDescendantConditions
    ? planDescendantConditions(
        bindDescendantConditions(descendantRules, declaredPaths),
        orderedRules
      )
    : undefined;

  const plannedStructural = planStructuralRelations(
    bindStructuralRelations(contextualRules),
    plannedDescendants?.admitted ?? [],
    orderedRules
  );

  const plannedPseudos = planPseudoElementConditions(localRules, orderedRules);

  const observedSubjects: OwnedTargetBinding[] = hasRules.map((rule) => ({
    rule,
    targetPath: getOwnershipPath(rule.nodes)
  }));

  return {
    plan: {
      orderedRules,
      ownershipRules,
      observedSubjects,
      descendantRules,
      declaredPaths,
      plannedDescendants,
      plannedStructural,
      plannedPseudos
    }
  };
}

export function collectModuleOrderCandidates(
  plan: ReturnType<typeof planModuleRelations>['plan'],
  sameNodeAnchors: readonly OwnedTargetBinding[],
  externalAnchors: readonly OwnedTargetBinding[]
): OrderInstance[] {
  const {
    plannedDescendants,
    descendantRules,
    declaredPaths,
    plannedStructural,
    plannedPseudos,
    observedSubjects
  } = plan;

  return [
    ...(
      plannedDescendants ??
      planDescendantConditions(bindDescendantConditions(descendantRules, declaredPaths))
    ).candidates,
    ...plannedStructural.instances,
    ...plannedPseudos.candidates,
    ...[...sameNodeAnchors, ...externalAnchors].map(({ rule, targetPath }) => ({
      rule,
      targetPath,
      sourceIndex: -1,
      specificity: selectorClassWeight(rule),
      relationRank: 0,
      declarations: rule.declarations
    })),
    ...observedSubjects.flatMap(({ rule, targetPath }) => {
      // Ancestor observations are rendered as qualifiers, only the subject branches.
      const groups = rule.nodes.at(-1)!.hasConditions;
      const candidate = {
        rule,
        targetPath,
        sourceIndex: -1,
        specificity: selectorClassWeight(rule),
        relationRank: 0,
        declarations: rule.declarations
      };
      return groups.length === 1
        ? groups[0]!.alternatives.map((observation) => ({ ...candidate, observation }))
        : [candidate];
    })
  ];
}
