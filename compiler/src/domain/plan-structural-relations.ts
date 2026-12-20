import { equivalentWriteWinners } from './equivalent-write-winners.js';
import type { ParsedCondition, ParsedStyleRule } from './parsed-stylesheet.js';
import type { DescendantInstance } from './plan-descendant-conditions.js';
import type { StructuralBinding } from './selector-bindings.js';

export type StructuralInstance = DescendantInstance<ParsedStyleRule>;

export function sameConditions(
  a: readonly ParsedCondition[],
  b: readonly ParsedCondition[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.kind !== b[i]!.kind || a[i]!.query !== b[i]!.query) {
      return false;
    }
  }
  return true;
}

export function planStructuralRelations(
  bindings: readonly StructuralBinding[],
  orderedRules?: ReadonlySet<ParsedStyleRule>
) {
  const instances = bindings.map((binding) => ({
    ...binding,
    declarations: binding.rule.declarations
  }));
  const groups = new Map<string, typeof instances>();
  for (const instance of instances) {
    const { rule } = instance;
    if (orderedRules?.has(rule)) {
      continue;
    }
    // Only identical selectors can discard competing writes. A narrower
    // match can still lose the cascade, even when both selectors apply.
    const key = JSON.stringify([rule.layer, rule.conditions, rule.nodes, rule.relations]);
    const group = groups.get(key) ?? [];
    group.push(instance);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    for (const [instance, indices] of equivalentWriteWinners(group)) {
      instance.declarations = indices.map((i) => instance.rule.declarations[i]!);
    }
  }
  return { instances };
}
