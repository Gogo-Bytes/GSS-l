import { compareCodeUnits } from '../domain/compare-code-units.js';
import type { ParsedCondition, ParsedRawAtRuleBlock } from '../domain/parsed-stylesheet.js';
import {
  fixedConditions,
  compareConditions,
  conditionGap,
  isResourceOrderQuery,
  mediaDisjoint,
  type RuleOrderConfig
} from '../domain/rule-order-planner.js';

type Definition = NonNullable<ParsedRawAtRuleBlock['definition']> & {
  conditions: readonly ParsedCondition[];
  origins: readonly { moduleId: string; offset: number }[];
};

type Position = {
  index: number;
  offset: number;
  conditions: readonly ParsedCondition[];
  slot: number;
};

function orderPositions(positions: Position[], config: RuleOrderConfig) {
  positions.sort((a, b) => a.offset - b.offset);
  for (const [i, current] of positions.entries()) {
    for (let j = 0; j < i; j++) {
      const prior = positions[j]!;
      const a = prior.conditions,
        b = current.conditions;
      if (mediaDisjoint(a, b)) {
        continue;
      }
      current.slot = Math.max(current.slot, prior.slot + conditionGap(a, b, config));
    }
  }
  positions.sort(
    (a, b) =>
      a.slot - b.slot ||
      compareConditions(a.conditions, b.conditions, config) ||
      a.offset - b.offset
  );
}

/** Redistribute only the original positions of like definitions. A resource
 * keeps its wrapper, source map and identity, and never receives a class. */
export function orderConditionalResources<
  T extends {
    layer: string | null | undefined;
    definition?: Definition;
  }
>(blocks: T[], config: RuleOrderConfig): T[] {
  const families = new Map<string, Position[]>();
  const fonts: { index: number; moduleId: string; offset: number }[] = [];
  for (const [index, { definition, layer }] of blocks.entries()) {
    if (!definition) {
      continue;
    }
    const { kind, name, conditions, origins } = definition;
    if (kind === 'font-face') {
      // Different selection signatures can cover the same glyph. Each face has one owner.
      const last = origins.reduce((a, b) => (a.offset > b.offset ? a : b));
      fonts.push({ index, moduleId: last.moduleId, offset: last.offset });
      continue;
    }
    const band = fixedConditions(conditions, config, 'resource').map((c) => [c.kind, c.query]);
    // Identical definitions collapse at the last authored occurrence per owner.
    const last = new Map<string, number>();
    for (const { moduleId, offset } of origins) {
      last.set(moduleId, Math.max(last.get(moduleId) ?? 0, offset));
    }
    for (const [moduleId, offset] of last) {
      const key = JSON.stringify([moduleId, kind, name, layer, band]);
      const positions = families.get(key) ?? [];
      positions.push({ index, offset, conditions, slot: 1 });
      families.set(key, positions);
    }
  }

  const output = [...blocks];
  const sortedFonts = [...fonts].sort(
    (a, b) => compareCodeUnits(a.moduleId, b.moduleId) || a.offset - b.offset
  );
  fonts.forEach(({ index }, i) => {
    output[index] = blocks[sortedFonts[i]!.index]!;
  });
  for (const positions of families.values()) {
    if (
      positions.length < 2 ||
      !positions.some((p) => p.conditions.some((c) => isResourceOrderQuery(c, config)))
    ) {
      continue;
    }
    const indices = positions.map((p) => p.index);
    orderPositions(positions, config);
    indices.forEach((index, i) => {
      output[index] = blocks[positions[i]!.index]!;
    });
  }
  return output;
}
