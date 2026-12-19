import { equivalentWriteWinners } from './equivalent-write-winners.js';
import {
  boundPredicates as predicate,
  type BoundDescendantTarget,
  type ConditionBinding,
  type DescendantRule
} from './selector-bindings.js';

export type DescendantInstance<R extends DescendantRule> = ConditionBinding<R> & {
  relationRank: number;
  declarations: R['declarations'];
};

function groupKey(candidate: DescendantInstance<DescendantRule>): string {
  const layer = candidate.rule.layer ?? '';
  const conditions = candidate.rule.conditions.map((c) => `${c.kind}:${c.query}`).join('&&');
  const source = (candidate.sourcePath ?? []).join('\0');
  const chain = candidate.witnesses
    .slice(1, -1)
    .map((w) => candidate.rule.nodes[w.nodeIndex]!.name);
  const preds = JSON.stringify([chain, predicate(candidate)]);
  return `${layer}\x1f${conditions}\x1f${source}\x1f${preds}`;
}

/**
 * Group identical bindings to prune overshadowed writes, while retaining all distinct
 * conditions so the Bucket + OrderSlot planner resolves equal-strength ties without GSS1205 errors.
 */
export function planDescendantConditions<R extends DescendantRule>(
  targets: readonly BoundDescendantTarget<R>[],
  orderedRules?: ReadonlySet<R>
): {
  instances: DescendantInstance<R>[];
  admitted: DescendantInstance<R>[];
  candidates: DescendantInstance<R>[];
} {
  const admitted: DescendantInstance<R>[] = [];
  const allCandidates: DescendantInstance<R>[] = [];
  const instances: DescendantInstance<R>[] = [];

  for (const { bindings } of targets) {
    const candidates: DescendantInstance<R>[] = bindings.map((binding) => ({
      ...binding,
      relationRank: predicate(binding).length,
      declarations: binding.rule.declarations
    }));
    allCandidates.push(...candidates);

    const groups = new Map<string, DescendantInstance<R>[]>();
    for (const candidate of candidates) {
      if (orderedRules?.has(candidate.rule)) {
        instances.push(candidate);
        admitted.push(candidate);
        continue;
      }
      const key = groupKey(candidate);
      const bucket = groups.get(key) ?? [];
      bucket.push(candidate);
      groups.set(key, bucket);
    }

    for (const group of groups.values()) {
      for (const [instance, selected] of equivalentWriteWinners(group)) {
        if (selected.admitted.length > 0) {
          admitted.push({
            ...instance,
            declarations: selected.admitted.map((i) => instance.declarations[i]!)
          });
        }
        if (selected.emitted.length > 0) {
          instances.push({
            ...instance,
            declarations: selected.emitted.map((i) => instance.declarations[i]!)
          });
        }
      }
    }
  }

  return { instances, admitted, candidates: allCandidates };
}
