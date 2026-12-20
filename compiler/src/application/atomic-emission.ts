import { planFixedModuleOrder } from '../domain/fixed-module-ranks.js';
import type { RuleOrderConfig } from '../domain/rule-order-planner.js';
import type { OwnedTargetBinding } from '../domain/order-occurrences.js';
import { getOwnershipPath } from '../domain/ownership-path.js';
import type { ParsedStyleRule } from '../domain/parsed-stylesheet.js';
import {
  collectModuleOrderCandidates,
  type planModuleRelations
} from '../domain/plan-module-relations.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { emitExternalRules } from './external-emission.js';
import type { NameAllocatorPort } from './name-allocator.js';
import { emitObservedRules } from './observed-emission.js';
import { emitOwnershipRules } from './ownership-emission.js';
import { planOwnershipTargets } from './ownership-planning.js';
import type { PlannedDeclaration } from './planned-declaration.js';
import { emitPseudoRules } from './pseudo-emission.js';
import type { MutableScopeNode } from './scope-exports.js';
import { emitRelationDeclarations } from './structural-emission.js';

export function emitAtomicRules(input: {
  moduleId: string;
  config: RuleOrderConfig;
  semanticRules: readonly ParsedStyleRule[];
  preservedLocalRules: readonly ParsedStyleRule[];
  localRules: readonly ParsedStyleRule[];
  sameNodeRules: readonly ParsedStyleRule[];
  externalRules: readonly ParsedStyleRule[];
  relationPlan: ReturnType<typeof planModuleRelations>['plan'];
  declarationFor: AtomicEmissionContext['declarationFor'];
  nameAllocator: NameAllocatorPort;
  roots: Map<string, MutableScopeNode>;
}) {
  const {
    moduleId,
    semanticRules,
    localRules,
    sameNodeRules,
    externalRules,
    declarationFor,
    nameAllocator,
    roots
  } = input;
  const {
    observedSubjects,
    plannedStructural,
    plannedPseudos,
    plannedDescendants,
    ownershipRules
  } = input.relationPlan;

  const bindAnchor = (rule: ParsedStyleRule): OwnedTargetBinding => ({
    rule,
    targetPath: getOwnershipPath(rule.nodes)
  });
  const sameNodeAnchors = sameNodeRules.map(bindAnchor);
  const externalAnchors = externalRules.map(bindAnchor);

  const rules: PlannedDeclaration[] = [];
  const moduleOrder = planFixedModuleOrder(
    [...semanticRules, ...input.preservedLocalRules],
    collectModuleOrderCandidates(input.relationPlan, sameNodeAnchors, [
      ...externalAnchors,
      ...input.preservedLocalRules.map(bindAnchor)
    ]),
    plannedDescendants !== undefined,
    input.relationPlan.orderedRules,
    input.config
  );

  const context: AtomicEmissionContext = {
    rules,
    moduleId,
    declarationFor,
    nameAllocator,
    roots,
    moduleOrder
  };

  const ownershipGroups = planOwnershipTargets(
    plannedDescendants ? [] : ownershipRules,
    input.relationPlan.declaredPaths
  );
  emitOwnershipRules({
    ...context,
    localRules,
    ownershipGroups,
    ...(plannedDescendants ? { descendants: plannedDescendants.instances } : {})
  });

  emitPseudoRules({ ...context, localRules, instances: plannedPseudos.instances });
  emitObservedRules({ ...context, subjects: observedSubjects });
  for (const instance of plannedStructural.instances) {
    emitRelationDeclarations(context, instance);
  }
  emitExternalRules({ ...context, sameNodeAnchors, externalAnchors });

  return { rules, moduleOrder };
}
