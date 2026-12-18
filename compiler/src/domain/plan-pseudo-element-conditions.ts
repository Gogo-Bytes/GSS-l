import { isPseudoElementRule } from './rule-classification.js';
import { planDescendantConditions, type DescendantInstance } from './plan-descendant-conditions.js';
import { bindDescendantConditions, type DescendantRule } from './selector-bindings.js';

type PseudoRule = DescendantRule & {
  relations: readonly string[];
};

export function planPseudoElementConditions<R extends PseudoRule>(
  localRules: readonly R[],
  targets: readonly { path: readonly string[]; ownership: boolean }[],
  orderedRules: ReadonlySet<R>
): { instances: DescendantInstance<R>[]; candidates: DescendantInstance<R>[] } {
  const groups = new Map<string, R[]>();
  for (const rule of localRules) {
    // Structural and observed rules already emit their own pseudo-element.
    if (!isPseudoElementRule(rule)) {
      continue;
    }
    const subject = rule.nodes.at(-1)!.pseudoElement!;
    const condKey = rule.conditions.map((c) => `${c.kind}:${c.query}`).join('&&');
    const key = `${rule.layer ?? ''}\x1f${condKey}\x1f${subject}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(rule);
    groups.set(key, bucket);
  }

  const instances: DescendantInstance<R>[] = [];
  const candidates: DescendantInstance<R>[] = [];

  for (const groupedRules of groups.values()) {
    for (const { path, ownership } of targets) {
      const applicable = ownership
        ? groupedRules
        : groupedRules.filter((rule) => rule.nodes.length === 1);
      const planned = planDescendantConditions(bindDescendantConditions(applicable, [path]));
      instances.push(
        ...planned.instances.filter((i) => !orderedRules.has(i.rule)),
        ...planned.candidates.filter((i) => orderedRules.has(i.rule))
      );
      candidates.push(...planned.candidates);
    }
  }
  return { instances, candidates };
}
