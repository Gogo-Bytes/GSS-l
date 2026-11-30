import { getOwnershipPath, matchesOwnedTarget } from './ownership-path.js';
import type { ParsedStyleRule } from './parsed-stylesheet.js';
import type { OwnedTargetBinding, OrderInstance } from './order-occurrences.js';
import { bindDescendantConditions, bindStructuralRelations } from './selector-bindings.js';
import { planDescendantConditions } from './plan-descendant-conditions.js';
import { planStructuralRelations } from './plan-structural-relations.js';
import { planPseudoElementConditions } from './plan-pseudo-element-conditions.js';
import { admittedPropertiesMayOverlap } from './module-order-policy.js';
import { isLocalElementRule, isPureOwnershipRule, isCurrentStateRule, isCurrentAttributeRule, isAncestorStateRule, isAncestorAttributeRule } from './rule-classification.js';

/** Coordinate existing proofs in their established diagnostic order. The
 * individual planners still own their relation and specificity semantics. */
export function planModuleRelations(localRules: readonly ParsedStyleRule[], semanticRules: readonly ParsedStyleRule[], orderedRules: ReadonlySet<ParsedStyleRule>) {
  const ownershipRules = localRules.filter(isPureOwnershipRule);
  const hasRules = localRules.filter(({ nodes }) => nodes.at(-1)?.hasConditions.length);
  const contextualRules = localRules.filter(({ relations }) => relations.some((relation) => relation !== 'descendant'));
  const descendantRules = localRules.filter((rule) =>
    isPureOwnershipRule(rule) || isCurrentStateRule(rule) || isCurrentAttributeRule(rule) ||
    isAncestorStateRule(rule) || isAncestorAttributeRule(rule)
  );
  const hasDescendantConditions = descendantRules.some(rule => orderedRules.has(rule)) || contextualRules.length > 0 || descendantRules.some((rule) => !isPureOwnershipRule(rule));
  const declaredPaths = semanticRules.flatMap(({ nodes }) => {
    const path = getOwnershipPath(nodes);
    return path.map((_, index) => path.slice(0, index + 1));
  });
  // These other emitters do not share the local element's bound-selector ordering proof.
  const otherSubjects = semanticRules.filter(r => !isLocalElementRule(r));
  const plannedDescendants = hasDescendantConditions ? planDescendantConditions(bindDescendantConditions(descendantRules, declaredPaths),
    !otherSubjects.length ? undefined : (target, effect) => !otherSubjects.some(r => (r.externalTarget || matchesOwnedTarget(getOwnershipPath(r.nodes), target)) &&
      r.declarations.some(d => admittedPropertiesMayOverlap(effect, d.property, undefined, r))), orderedRules) : undefined;
  if (plannedDescendants?.ambiguity) return { ambiguity: plannedDescendants.ambiguity };
  const plannedStructural = planStructuralRelations(bindStructuralRelations(contextualRules), plannedDescendants?.instances ?? [], hasRules, orderedRules);
  if (plannedStructural.ambiguity) return { ambiguity: plannedStructural.ambiguity };
  const plannedPseudos = planPseudoElementConditions(localRules, orderedRules);
  if (plannedPseudos.ambiguity) return { ambiguity: plannedPseudos.ambiguity };
  const observedSubjects: OwnedTargetBinding[] = hasRules.map((rule) => ({
    rule, targetPath: getOwnershipPath(rule.nodes)
  }));
  return { plan: { orderedRules, ownershipRules, observedSubjects, descendantRules, declaredPaths,
    plannedDescendants, plannedStructural, plannedPseudos } };
}

/** Preserve the planner's candidate/instance choices and their established order.
 * In the pure path, descendant candidates are intentionally collected only when
 * ordering is planned, after compatibility and preserved-fallback decisions. */
export function collectModuleOrderCandidates(
  plan: NonNullable<ReturnType<typeof planModuleRelations>['plan']>,
  sameNodeAnchors: readonly OwnedTargetBinding[],
  externalAnchors: readonly OwnedTargetBinding[]
): OrderInstance[] {
  const { plannedDescendants, descendantRules, declaredPaths, plannedStructural, plannedPseudos, observedSubjects } = plan;
  return [
    ...(plannedDescendants ?? planDescendantConditions(bindDescendantConditions(descendantRules, declaredPaths))).candidates,
    ...plannedStructural.instances,
    ...plannedPseudos.candidates,
    ...[...sameNodeAnchors, ...externalAnchors].map(({ rule, targetPath }) => ({
      rule, targetPath, sourceIndex: -1, specificity: rule.nodes.length,
      relationRank: 0, declarations: rule.declarations
    })),
    ...observedSubjects.flatMap(({ rule, targetPath }) => {
      const groups = rule.nodes.at(-1)!.hasConditions;
      const candidate = { rule, targetPath, sourceIndex: -1, specificity: rule.nodes.length,
        relationRank: 0, declarations: rule.declarations };
      // A conjunction emits one selector bound to this rule; a single list emits branch witnesses.
      return groups.length === 1
        ? groups[0]!.alternatives.map(observation => ({ ...candidate, observation }))
        : [candidate];
    })
  ];
}
