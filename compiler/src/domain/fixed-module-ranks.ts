import {
  isPhysicalSingleEffectLonghand,
  isPropertyOrderReuseBarrier,
  propertiesMayOverlapForModuleOrder,
  propertyOrderPriority
} from './module-order-policy.js';
import {
  collectOrderOccurrences,
  type OrderBinding,
  type OrderInstance,
  type OrderOccurrence as Occurrence
} from './order-occurrences.js';
import type { ParsedDeclaration, ParsedStyleRule } from './parsed-stylesheet.js';
import {
  compareConditionBands,
  compareConditions,
  conditionGap,
  mediaDisjoint,
  type RuleOrderConfig
} from './rule-order-planner.js';
import { hasNodeDomTests, pseudoSubject } from './rule-classification.js';

type Version = { rank: number; conditions: ParsedStyleRule['conditions'] };
type DeclarationOrder = { atomRank: number; orderSlot: number };

function overlap(a: Occurrence, b: Occurrence): boolean {
  return (
    propertiesMayOverlapForModuleOrder(a.propertyKey, b.propertyKey) &&
    !mediaDisjoint(a.instance.rule.conditions, b.instance.rule.conditions)
  );
}

export function planFixedModuleOrder(
  rules: readonly ParsedStyleRule[],
  instances: readonly OrderInstance[],
  orderedRules?: ReadonlySet<ParsedStyleRule>,
  config: RuleOrderConfig = {}
) {
  const { occurrences, key } = collectOrderOccurrences(rules, instances);
  const authored = (a: Occurrence, b: Occurrence) =>
    a.instance.rule.sourceOrdinal - b.instance.rule.sourceOrdinal || a.index - b.index;

  const pending = new Set(occurrences);
  const orders = new Map<string, DeclarationOrder>();

  for (const first of occurrences) {
    if (!pending.delete(first)) {
      continue;
    }
    const family = collectOverlapFamily(first, pending, config);

    const mixedCustom =
      first.propertyKey.startsWith('--') &&
      family.some((o) => o.declaration.property !== first.declaration.property);

    const orderedSequence =
      Boolean(orderedRules?.has(first.instance.rule)) &&
      (!mixedCustom || family.every((o) => Boolean(orderedRules?.has(o.instance.rule))));

    if (new Set(family.map(({ declaration }) => declaration)).size < 2) {
      for (const o of family) {
        orders.set(o.key, { atomRank: 1, orderSlot: 1 });
      }
      continue;
    }

    // The browser resolves selector specificity. Only property policy can
    // precede source order within this competition group.
    const compare = (a: Occurrence, b: Occurrence) =>
      (orderedSequence
        ? 0
        : propertyOrderPriority(a.declaration.property) -
          propertyOrderPriority(b.declaration.property)) || authored(a, b);

    // Only an entire source position (all equal branches and bindings) may contract.
    family.sort(compare);
    const buckets = groupByComparator(family, compare);
    const groups = orderedSequence || mixedCustom ? buckets : mergePureRuns(buckets);
    assignOrders(groups, orderedSequence, config, orders);
  }

  return {
    get(declaration: ParsedDeclaration, binding: OrderBinding): DeclarationOrder {
      const order = orders.get(key(declaration, binding));
      if (!order) {
        throw new Error('Missing module order for bound declaration');
      }
      return order;
    }
  };
}

function groupByComparator(
  family: readonly Occurrence[],
  compare: (a: Occurrence, b: Occurrence) => number
): Occurrence[][] {
  const buckets: Occurrence[][] = [];
  for (const o of family) {
    const previous = buckets.at(-1);
    if (previous && compare(previous[0]!, o) === 0) {
      previous.push(o);
    } else {
      buckets.push([o]);
    }
  }
  return buckets;
}

function collectOverlapFamily(
  first: Occurrence,
  pending: Set<Occurrence>,
  config: RuleOrderConfig
): Occurrence[] {
  const family = [first];
  for (let i = 0; i < family.length; i += 1) {
    for (const other of pending) {
      if (
        other.instance.rule.layer !== first.instance.rule.layer ||
        compareConditionBands(
          other.instance.rule.conditions,
          first.instance.rule.conditions,
          config
        ) !== 0 ||
        pseudoSubject(other.instance.rule) !== pseudoSubject(first.instance.rule) ||
        other.declaration.important !== first.declaration.important ||
        !overlap(family[i]!, other)
      ) {
        continue;
      }
      pending.delete(other);
      family.push(other);
    }
  }
  return family;
}

function assignOrders(
  groups: readonly Occurrence[][],
  orderedSequence: boolean,
  config: RuleOrderConfig,
  orders: Map<string, DeclarationOrder>
) {
  // Each group represents one write. Its incoming edges only come from
  // earlier groups in semantic order, even if the default media order differs.
  const placed: { write: Occurrence; orderSlot: number; ancestors: Map<string, Version> }[] = [];
  for (const group of groups) {
    const write = group[0]!;
    const conditions = write.instance.rule.conditions;
    let orderSlot = 1;
    const ancestors = new Map<string, Version>();
    for (const previous of placed) {
      const sameSequence = orderedSequence && previous.write.instance.rule === write.instance.rule;
      if (!sameSequence && !overlap(previous.write, write)) {
        continue;
      }
      const gap = conditionGap(previous.write.instance.rule.conditions, conditions, config);
      orderSlot = Math.max(orderSlot, previous.orderSlot + gap);
      // Project paths through other properties onto each property's versions.
      // Only the greatest (rank, K) can constrain a future version.
      for (const [property, version] of previous.ancestors) {
        const old = ancestors.get(property);
        if (
          !old ||
          version.rank > old.rank ||
          (version.rank === old.rank &&
            compareConditions(version.conditions, old.conditions, config) > 0)
        ) {
          ancestors.set(property, version);
        }
      }
    }
    const predecessor = ancestors.get(write.propertyKey);
    const atomRank = predecessor
      ? predecessor.rank + conditionGap(predecessor.conditions, conditions, config)
      : 1;
    ancestors.set(write.propertyKey, { rank: atomRank, conditions });
    placed.push({ write, orderSlot, ancestors });
    for (const o of group) {
      orders.set(o.key, { atomRank, orderSlot });
    }
  }
}

function reusablePureOccurrence({ instance }: Occurrence): boolean {
  const rule = instance.rule;
  return (
    rule.nodes.length === 1 &&
    instance.targetPath.length === 1 &&
    !instance.sourcePath &&
    instance.sourceIndex === -1 &&
    !instance.observation &&
    !rule.externalTarget &&
    !rule.externalCondition &&
    rule.relations.length === 0 &&
    rule.nodes.every(
      (node) =>
        !hasNodeDomTests(node) && node.hasConditions.length === 0 && node.pseudoElement === null
    )
  );
}

function declarationSignature({ declaration: d, instance }: Occurrence): string {
  const rule = instance.rule;
  return JSON.stringify([
    rule.conditions,
    rule.selectorListGuard,
    rule.extraClassWeight,
    d.property,
    d.authoredProperty,
    d.fallbacks?.map(({ property, value }) => [property, value]),
    d.value,
    d.important
  ]);
}

function mergePureRuns(buckets: Occurrence[][]): Occurrence[][] {
  const property = buckets[0]![0]!.declaration.property;
  const isolatedPhysical =
    isPhysicalSingleEffectLonghand(property) &&
    buckets.every((bucket) => bucket.every((o) => o.declaration.property === property));

  const groups: Occurrence[][] = [];
  const signatures: (string | undefined)[] = [];
  for (const bucket of buckets) {
    const value = declarationSignature(bucket[0]!);
    const eligible = bucket.every(
      (o) =>
        reusablePureOccurrence(o) &&
        (isolatedPhysical || !isPropertyOrderReuseBarrier(o.declaration.property)) &&
        declarationSignature(o) === value
    );
    // Connected families can still contain disjoint pairs. Move a bucket
    // only across writes with no incident edge, stopping at the first barrier.
    let i = groups.length - 1;
    if (eligible) {
      while (i >= 0 && !overlap(groups[i]![0]!, bucket[0]!)) {
        i--;
      }
    }
    if (eligible && i >= 0 && signatures[i] === value) {
      groups[i]!.push(...bucket);
    } else {
      groups.push(bucket);
      signatures.push(eligible ? value : undefined);
    }
  }
  return groups;
}
