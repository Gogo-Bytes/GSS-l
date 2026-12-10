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
import { sameConditions } from './plan-structural-relations.js';
import { hasNodeDomTests } from './rule-classification.js';
import { semanticOrderHeights } from './semantic-order-heights.js';

type DeclarationOrder = { atomRank: number; orderSlot: number };

/**
 * Project semantic height, fixed property priority and authored occurrence into
 * output slots (`Bucket + OrderSlot`), then number versions independently per property.
 * All equal-strength coactive competitors receive deterministic authored slots without GSS1205 errors.
 */
export function planFixedModuleOrder(
  rules: readonly ParsedStyleRule[],
  instances: readonly OrderInstance[],
  preservesWitnessStrength = false,
  orderedRules?: ReadonlySet<ParsedStyleRule>
) {
  const { occurrences, key } = collectOrderOccurrences(rules, instances);
  const authored = (a: Occurrence, b: Occurrence) =>
    a.instance.rule.sourceOrdinal - b.instance.rule.sourceOrdinal || a.index - b.index;

  const sourceSlots = orderedRules?.size
    ? new Map(
        occurrences
          .filter((o) => orderedRules.has(o.instance.rule))
          .sort(authored)
          .map((o, i) => [o, i + 1])
      )
    : undefined;

  const pending = new Set(occurrences);
  const orders = new Map<string, DeclarationOrder>();
  const overlap = (a: Occurrence, b: Occurrence) =>
    propertiesMayOverlapForModuleOrder(a.propertyKey, b.propertyKey);

  for (const first of occurrences) {
    if (!pending.delete(first)) continue;
    const family = [first];
    for (let i = 0; i < family.length; i += 1) {
      for (const other of pending) {
        if (
          other.instance.rule.layer !== first.instance.rule.layer ||
          !sameConditions(other.instance.rule.conditions, first.instance.rule.conditions) ||
          other.instance.rule.nodes.at(-1)?.pseudoElement !==
            first.instance.rule.nodes.at(-1)?.pseudoElement ||
          other.declaration.important !== first.declaration.important ||
          !overlap(family[i]!, other)
        ) {
          continue;
        }
        pending.delete(other);
        family.push(other);
      }
    }

    const mixedCustom =
      first.propertyKey.startsWith('--') &&
      family.some((o) => o.declaration.property !== first.declaration.property);

    const orderedSequence =
      Boolean(orderedRules?.has(first.instance.rule)) &&
      (!mixedCustom || family.every((o) => Boolean(orderedRules?.has(o.instance.rule))));

    if (new Set(family.map(({ declaration }) => declaration)).size < 2) {
      continue;
    }

    const heights = new Map(semanticOrderHeights(family, preservesWitnessStrength));

    // Lift equal-specificity owned current-subject rules into the same height band so composable scopes preserve authored ties.
    const byCurrentStrength = new Map<string, number>();
    const currentStrengthKey = (o: Occurrence) => `${o.propertyKey}\x1f${o.instance.specificity}`;
    const isCurrentBand = (o: Occurrence) => {
      const subject = o.instance.rule.nodes.at(-1)!;
      return (
        !o.instance.rule.externalTarget &&
        !o.instance.rule.externalCondition &&
        o.instance.rule.relations.every((r) => r === 'descendant') &&
        o.instance.rule.nodes.slice(0, -1).every((n) => !hasNodeDomTests(n)) &&
        o.instance.rule.nodes.every((n) => n.hasConditions.length === 0) &&
        !subject.tagPrefix &&
        !subject.externalQualifiers?.length &&
        subject.states.every((state) => !state.includes('('))
      );
    };

    for (const o of family) {
      if (isCurrentBand(o)) {
        const sk = currentStrengthKey(o);
        byCurrentStrength.set(sk, Math.max(heights.get(o)!, byCurrentStrength.get(sk) ?? 0));
      }
    }
    for (const o of family) {
      if (isCurrentBand(o)) {
        heights.set(o, byCurrentStrength.get(currentStrengthKey(o))!);
      }
    }

    if (orderedSequence) {
      const byInstance = new Map<Occurrence['instance'], number>();
      for (const o of family) {
        byInstance.set(o.instance, Math.max(heights.get(o)!, byInstance.get(o.instance) ?? 0));
      }
      for (const o of family) {
        heights.set(o, byInstance.get(o.instance)!);
      }
    }

    const compare = (a: Occurrence, b: Occurrence) =>
      heights.get(a)! - heights.get(b)! ||
      (orderedSequence
        ? 0
        : propertyOrderPriority(a.declaration.property) -
          propertyOrderPriority(b.declaration.property)) ||
      authored(a, b);

    const slots =
      orderedSequence && sourceSlots
        ? family.map((o) => sourceSlots.get(o)!).sort((a, b) => a - b)
        : undefined;

    family.sort(compare);

    let orderSlot = 0;
    const previousByProperty = new Map<string, { occurrence: Occurrence; atomRank: number }>();
    family.forEach((occurrence, index) => {
      if (index === 0 || compare(family[index - 1]!, occurrence) !== 0) {
        orderSlot += 1;
      }
      const property = occurrence.propertyKey;
      const previous = previousByProperty.get(property);
      const atomRank =
        previous === undefined
          ? 1
          : previous.atomRank + Number(compare(previous.occurrence, occurrence) !== 0);
      previousByProperty.set(property, { occurrence, atomRank });
      orders.set(occurrence.key, { atomRank, orderSlot: slots?.[index] ?? orderSlot });
    });

    if (!orderedSequence && !mixedCustom) {
      reuseContiguousPureOrders(family, heights, orders);
    }
  }

  return {
    get(declaration: ParsedDeclaration, binding: OrderBinding): DeclarationOrder | undefined {
      return orders.get(key(declaration, binding));
    }
  };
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
        !hasNodeDomTests(node) &&
        node.hasConditions.length === 0 &&
        node.pseudoElement === null
    )
  );
}

function declarationSignature({ declaration }: Occurrence): string {
  const fallbackStr = declaration.fallbacks?.map(({ value }) => value).join('\x1e') ?? '';
  return `${declaration.property}\x1f${fallbackStr}\x1f${declaration.value}\x1f${declaration.important ? '1' : '0'}`;
}

function reuseContiguousPureOrders(
  family: readonly Occurrence[],
  heights: ReadonlyMap<Occurrence, number>,
  orders: Map<string, DeclarationOrder>
) {
  const property = family[0]!.declaration.property;
  const isolatedPhysical =
    isPhysicalSingleEffectLonghand(property) &&
    family.every((occurrence) => occurrence.declaration.property === property);

  const buckets = new Map<number, Occurrence[]>();
  for (const occurrence of family) {
    const orderSlot = orders.get(occurrence.key)!.orderSlot;
    const bucket = buckets.get(orderSlot) ?? [];
    bucket.push(occurrence);
    buckets.set(orderSlot, bucket);
  }

  let previous: { semantic: string; order: DeclarationOrder } | undefined;
  for (const bucket of buckets.values()) {
    const value = declarationSignature(bucket[0]!);
    const eligible = bucket.every(
      (occurrence) =>
        heights.get(occurrence) === 0 &&
        reusablePureOccurrence(occurrence) &&
        (isolatedPhysical || !isPropertyOrderReuseBarrier(occurrence.declaration.property)) &&
        declarationSignature(occurrence) === value
    );
    if (!eligible) {
      previous = undefined;
      continue;
    }
    const representative =
      previous?.semantic === value ? previous.order : orders.get(bucket[0]!.key)!;
    for (const occurrence of bucket) {
      orders.set(occurrence.key, representative);
    }
    previous = { semantic: value, order: representative };
  }
}
