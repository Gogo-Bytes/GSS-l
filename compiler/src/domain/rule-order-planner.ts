import { compareCodeUnits } from './compare-code-units.js';
import { comparePropertyRenderOrder } from './module-order-policy.js';
import type { ParsedCondition } from './parsed-stylesheet.js';

export type OrderableCondition = ParsedCondition;

export type OrderableRule = {
  className: string;
  orderKey?: string;
  identity: { property: string; atomRank?: number; orderSlot?: number };
  layer?: string | null;
  relationRank?: number;
  wrappers?: readonly OrderableCondition[];
};

export type RuleOrderConfig = {
  layers?: readonly string[];
  conditions?: Partial<Record<OrderableCondition['kind'], readonly string[]>>;
};

export function compareRuleOrder(
  left: OrderableRule,
  right: OrderableRule,
  config: RuleOrderConfig
): number {
  const layerOrder = compareRegisteredValue(
    left.layer ?? '',
    right.layer ?? '',
    config.layers ?? [],
    ''
  );
  if (layerOrder !== 0) return layerOrder;

  const conditions = compareConditions(left.wrappers ?? [], right.wrappers ?? [], config);
  if (conditions !== 0) return conditions;

  const orderSlot = (left.identity.orderSlot ?? 0) - (right.identity.orderSlot ?? 0);
  if (orderSlot !== 0) return orderSlot;

  const relation = (left.relationRank ?? 0) - (right.relationRank ?? 0);
  if (relation !== 0) return relation;

  const property = comparePropertyRenderOrder(left.identity.property, right.identity.property);
  if (property !== 0) return property;

  return compareCodeUnits(left.orderKey ?? left.className, right.orderKey ?? right.className);
}

function compareConditions(
  left: readonly OrderableCondition[],
  right: readonly OrderableCondition[],
  config: RuleOrderConfig
): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftCondition = left[index];
    const rightCondition = right[index];
    if (!leftCondition) return -1;
    if (!rightCondition) return 1;

    const kind = compareCodeUnits(leftCondition.kind, rightCondition.kind);
    if (kind !== 0) return kind;

    const query = compareConditionQuery(
      leftCondition.kind,
      leftCondition.query,
      rightCondition.query,
      config.conditions?.[leftCondition.kind] ?? []
    );
    if (query !== 0) return query;
  }
  return 0;
}

/**
 * Built-in responsive breakpoint intelligence (Convention over Configuration):
 * - Mobile-first `min-width` / `min-inline-size` sorts ascending by pixel equivalent (e.g. 640px < 768px < 1024px)
 * - Desktop-first `max-width` / `max-inline-size` sorts descending by pixel equivalent (e.g. 1024px < 768px < 640px)
 */
function parseResponsiveBreakpoint(query: string): { kind: 'min' | 'max'; px: number } | undefined {
  const match = /^\s*\(\s*(min|max)-(?:width|inline-size)\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*\)\s*$/i.exec(
    query
  );
  if (!match) return undefined;
  const kind = match[1]!.toLowerCase() as 'min' | 'max';
  const raw = Number(match[2]);
  const unit = match[3]!.toLowerCase();
  const px = unit === 'px' ? raw : raw * 16;
  return { kind, px };
}

function compareConditionQuery(
  kind: OrderableCondition['kind'],
  left: string,
  right: string,
  registered: readonly string[]
): number {
  if (left === right) return 0;
  const leftRank = registered.indexOf(left);
  const rightRank = registered.indexOf(right);
  if (leftRank >= 0 && rightRank >= 0) return leftRank - rightRank;
  if (leftRank >= 0) return -1;
  if (rightRank >= 0) return 1;

  if (kind === 'media' || kind === 'container') {
    const leftBp = parseResponsiveBreakpoint(left);
    const rightBp = parseResponsiveBreakpoint(right);
    // Compare groups before values. Falling back to text for a mixed pair can
    // put a compound query between 1024px and 640px and create a comparison cycle.
    if (leftBp && !rightBp) return -1;
    if (rightBp && !leftBp) return 1;
    if (leftBp && rightBp) {
      if (leftBp.kind !== rightBp.kind) return leftBp.kind === 'max' ? -1 : 1;
      if (leftBp.px !== rightBp.px) {
        return leftBp.kind === 'min' ? leftBp.px - rightBp.px : rightBp.px - leftBp.px;
      }
    }
  }

  return compareCodeUnits(left, right);
}

function compareRegisteredValue(
  left: string,
  right: string,
  registered: readonly string[],
  first?: string
): number {
  if (left === right) return 0;
  if (left === first) return -1;
  if (right === first) return 1;

  const leftRank = registered.indexOf(left);
  const rightRank = registered.indexOf(right);
  if (leftRank >= 0 && rightRank >= 0) return leftRank - rightRank;
  if (leftRank >= 0) return -1;
  if (rightRank >= 0) return 1;
  return compareCodeUnits(left, right);
}
