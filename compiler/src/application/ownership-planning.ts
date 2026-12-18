import {
  resolveTargetDeclarations,
  type ResolvedTarget
} from '../domain/resolve-target-declarations.js';
import type { ParsedCondition, ParsedStyleRule } from '../domain/parsed-stylesheet.js';
import { groupRulesByCondition, ruleCondition } from './condition-context.js';

export type PlannedOwnershipGroup = {
  wrappers: readonly ParsedCondition[];
  condition: string;
  layer: string | null;
  targets: readonly ResolvedTarget<ParsedStyleRule>[];
};

/** Plan pure ownership output after fallback selection. Keep all declared local
 * prefixes, including empty winners; these are not the pre-pruning order candidates. */
export function planOwnershipTargets(
  ownershipRules: readonly ParsedStyleRule[],
  declaredPaths: readonly (readonly string[])[]
): readonly PlannedOwnershipGroup[] {
  return [...groupRulesByCondition(ownershipRules).values()].map((groupedRules) => {
    const wrappers = groupedRules[0]!.conditions;
    const layer = groupedRules[0]!.layer;
    return {
      wrappers,
      condition: ruleCondition(groupedRules[0]!),
      layer,
      targets: resolveTargetDeclarations(groupedRules, declaredPaths)
    };
  });
}
