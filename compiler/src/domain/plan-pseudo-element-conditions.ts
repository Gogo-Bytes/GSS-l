import { isPseudoElementRule } from './rule-classification.js';
import { getOwnershipPath } from './ownership-path.js';
import { planDescendantConditions, type DescendantInstance } from './plan-descendant-conditions.js';
import { sameConditions } from './plan-structural-relations.js';
import { bindDescendantConditions, type DescendantRule } from './selector-bindings.js';

type PseudoRule = DescendantRule & {
  relations: readonly string[];
};

export function planPseudoElementConditions<R extends PseudoRule>(
  semanticRules: readonly R[],
  orderedRules: ReadonlySet<R>
): { instances: DescendantInstance<R>[]; candidates: DescendantInstance<R>[] } {
  const groups = new Map<string, R[]>();
  for (const rule of semanticRules) {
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
    const first = groupedRules[0]!;
    const targets = new Map<string, { path: readonly string[]; ownership: boolean }>();
    for (const rule of semanticRules) {
      if (
        rule.layer !== first.layer ||
        !sameConditions(rule.conditions as never, first.conditions as never)
      ) {
        continue;
      }
      const authoredPath = getOwnershipPath(rule.nodes);
      authoredPath.forEach((_, index) => {
        const path = authoredPath.slice(0, index + 1);
        const key = path.join('\0');
        const ownership = rule.relations
          .slice(0, index)
          .every((relation) => relation === 'descendant');
        targets.set(key, {
          path,
          ownership: ownership || (targets.get(key)?.ownership ?? false)
        });
      });
    }
    for (const { path, ownership } of targets.values()) {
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
