import { compareCodeUnits } from './compare-code-units.js';
import { comparePropertyRenderOrder } from './module-order-policy.js';
import { isQueryCondition, type ParsedCondition } from './parsed-stylesheet.js';

export type OrderableCondition = ParsedCondition;

export type OrderableRule = ({ className: string; orderKey?: string } | { orderKey: string }) & {
  identity: { property: string; atomRank?: number; orderSlot?: number };
  layer?: string | null;
  wrappers?: readonly OrderableCondition[];
};

export type RuleOrderConfig = {
  layers?: readonly string[];
  conditions?: Partial<Record<OrderableCondition['kind'], readonly string[]>>;
};

function stableKey(rule: OrderableRule) {
  return 'className' in rule ? (rule.orderKey ?? rule.className) : rule.orderKey;
}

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
  if (layerOrder !== 0) {
    return layerOrder;
  }

  const a = left.wrappers ?? [];
  const b = right.wrappers ?? [];
  const band = compareConditionBands(a, b, config);
  if (band !== 0) {
    return band;
  }

  const orderSlot = (left.identity.orderSlot ?? 1) - (right.identity.orderSlot ?? 1);
  if (orderSlot !== 0) {
    return orderSlot;
  }

  const conditions = compareConditions(a, b, config);
  if (conditions !== 0) {
    return conditions;
  }

  const property = comparePropertyRenderOrder(left.identity.property, right.identity.property);
  if (property !== 0) {
    return property;
  }

  return compareCodeUnits(stableKey(left), stableKey(right));
}

// Configured supports and container queries keep their original resource positions.
export function isResourceOrderQuery(
  condition: OrderableCondition,
  config: RuleOrderConfig
): boolean {
  return (
    condition.kind === 'media' ||
    (isQueryCondition(condition) && !config.conditions?.[condition.kind]?.length)
  );
}

// A fixed projection keeps the comparator transitive.
export function fixedConditions(
  chain: readonly OrderableCondition[],
  config: RuleOrderConfig,
  subject: 'style' | 'resource'
) {
  const band: OrderableCondition[] = [];
  for (const condition of chain) {
    const { kind, query } = condition;
    if (
      subject === 'style' ? isQueryCondition(condition) : isResourceOrderQuery(condition, config)
    ) {
      const registered = config.conditions?.[kind];
      if (registered?.length) {
        band.push(registered.includes(query) ? condition : { kind, query: '' });
      }
    } else if (subject === 'style' && kind === 'scope') {
      // Nested scopes can select the same nearest root.
      if (band.at(-1)?.kind !== 'scope') {
        band.push({ kind, query: '' });
      }
    } else {
      band.push(condition);
    }
  }
  return band;
}

export function compareConditionBands(
  left: readonly OrderableCondition[],
  right: readonly OrderableCondition[],
  config: RuleOrderConfig
): number {
  return compareConditions(
    fixedConditions(left, config, 'style'),
    fixedConditions(right, config, 'style'),
    config
  );
}

// A strict within-slot order already preserves the edge. Equal keys must
// not fall through to a property or generated-name tie breaker.
export function conditionGap(
  prior: readonly OrderableCondition[],
  next: readonly OrderableCondition[],
  config: RuleOrderConfig
): 0 | 1 {
  return compareConditions(prior, next, config) < 0 ? 0 : 1;
}

export function compareConditions(
  left: readonly OrderableCondition[],
  right: readonly OrderableCondition[],
  config: RuleOrderConfig
): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftCondition = left[index];
    const rightCondition = right[index];
    if (!leftCondition) {
      return -1;
    }
    if (!rightCondition) {
      return 1;
    }

    const kind = compareCodeUnits(leftCondition.kind, rightCondition.kind);
    if (kind !== 0) {
      return kind;
    }

    const query = compareConditionQuery(
      leftCondition.kind,
      leftCondition.query,
      rightCondition.query,
      config.conditions?.[leftCondition.kind] ?? []
    );
    if (query !== 0) {
      return query;
    }
  }
  return 0;
}

/**
 * Built-in responsive breakpoint intelligence (Convention over Configuration):
 * - Mobile-first `min-width` / `min-inline-size` sorts ascending by pixel equivalent (e.g. 640px < 768px < 1024px)
 * - Desktop-first `max-width` / `max-inline-size` sorts descending by pixel equivalent (e.g. 1024px < 768px < 640px)
 */
function parseResponsiveBreakpoint(
  query: string
): { kind: 'min' | 'max'; px: number; absoluteWidth: boolean } | undefined {
  const match =
    /^\s*\(\s*(min|max)-(width|inline-size)\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*\)\s*$/i.exec(
      query
    );
  if (!match) {
    return undefined;
  }
  const kind = match[1]!.toLowerCase() as 'min' | 'max';
  const raw = Number(match[3]);
  const unit = match[4]!.toLowerCase();
  const px = unit === 'px' ? raw : raw * 16;
  const absoluteWidth =
    unit === 'px' && match[2]!.toLowerCase() === 'width' && Number.isSafeInteger(px);
  return { kind, px, absoluteWidth };
}

// A layout estimate (e.g. 1em = 16px) must never be used to prove exclusion.
// Recognize only a strict gap between inclusive integer viewport bounds.
export function mediaDisjoint(a: readonly OrderableCondition[], b: readonly OrderableCondition[]) {
  let min = -Infinity,
    max = Infinity;
  for (const { kind, query } of [...a, ...b]) {
    if (kind !== 'media') {
      continue;
    }
    const bound = parseResponsiveBreakpoint(query);
    if (!bound?.absoluteWidth) {
      continue;
    }
    if (bound.kind === 'min') {
      min = Math.max(min, bound.px);
    } else {
      max = Math.min(max, bound.px);
    }
  }
  return min > max;
}

function compareConditionQuery(
  kind: OrderableCondition['kind'],
  left: string,
  right: string,
  registered: readonly string[]
): number {
  if (left === right) {
    return 0;
  }
  const leftRank = registered.indexOf(left);
  const rightRank = registered.indexOf(right);
  if (leftRank >= 0 && rightRank >= 0) {
    return leftRank - rightRank;
  }
  if (leftRank >= 0) {
    return -1;
  }
  if (rightRank >= 0) {
    return 1;
  }

  if (kind === 'media' || kind === 'container') {
    const leftBp = parseResponsiveBreakpoint(left);
    const rightBp = parseResponsiveBreakpoint(right);
    // Compare groups before values. Falling back to text for a mixed pair can
    // put a compound query between 1024px and 640px and create a comparison cycle.
    if (leftBp && !rightBp) {
      return -1;
    }
    if (rightBp && !leftBp) {
      return 1;
    }
    if (leftBp && rightBp) {
      if (leftBp.kind !== rightBp.kind) {
        return leftBp.kind === 'max' ? -1 : 1;
      }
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
  if (left === right) {
    return 0;
  }
  if (left === first) {
    return -1;
  }
  if (right === first) {
    return 1;
  }

  const leftRank = registered.indexOf(left);
  const rightRank = registered.indexOf(right);
  if (leftRank >= 0 && rightRank >= 0) {
    return leftRank - rightRank;
  }
  if (leftRank >= 0) {
    return -1;
  }
  if (rightRank >= 0) {
    return 1;
  }
  return compareCodeUnits(left, right);
}
