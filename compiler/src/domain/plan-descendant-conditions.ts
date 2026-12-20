import { equivalentWriteWinners } from './equivalent-write-winners.js';
import {
  boundPredicates as predicate,
  type BoundDescendantTarget,
  type ConditionBinding,
  type DescendantRule
} from './selector-bindings.js';

export type DescendantInstance<R extends DescendantRule> = ConditionBinding<R> & {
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

export function planDescendantConditions<R extends DescendantRule>(
  targets: readonly BoundDescendantTarget<R>[],
  orderedRules?: ReadonlySet<R>
): {
  instances: DescendantInstance<R>[];
  candidates: DescendantInstance<R>[];
} {
  const allCandidates: DescendantInstance<R>[] = [];
  const instances: DescendantInstance<R>[] = [];

  for (const { bindings } of targets) {
    const candidates: DescendantInstance<R>[] = bindings.map((binding) => ({
      ...binding,
      declarations: binding.rule.declarations
    }));
    allCandidates.push(...candidates);

    const groups = new Map<string, DescendantInstance<R>[]>();
    for (const candidate of candidates) {
      if (orderedRules?.has(candidate.rule)) {
        instances.push(candidate);
        continue;
      }
      const key = groupKey(candidate);
      const bucket = groups.get(key) ?? [];
      bucket.push(candidate);
      groups.set(key, bucket);
    }

    for (const group of groups.values()) {
      for (const [instance, selected] of equivalentWriteWinners(group)) {
        if (selected.length > 0) {
          instances.push({
            ...instance,
            declarations: selected.map((i) => instance.declarations[i]!)
          });
        }
      }
    }
  }

  return { instances, candidates: allCandidates };
}
