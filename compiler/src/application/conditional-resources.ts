import { compareCodeUnits } from '../domain/compare-code-units.js';
import type { ParsedCondition } from '../domain/parsed-stylesheet.js';
import {
  fixedConditions,
  compareConditions,
  conditionGap,
  mediaDisjoint,
  type RuleOrderConfig
} from '../domain/rule-order-planner.js';

type Definition = {
  kind: 'keyframes' | 'property';
  name: string;
  conditions: readonly ParsedCondition[];
  origins: readonly { moduleId: string; offset: number }[];
};

type Position = {
  index: number;
  offset: number;
  conditions: readonly ParsedCondition[];
  slot: number;
  shared: boolean;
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
  const families = new Map<string, Map<string, Position[]>>();
  for (const [index, { definition, layer }] of blocks.entries()) {
    if (!definition) {
      continue;
    }
    const { kind, name, conditions, origins } = definition;
    // Leave different supports/container contexts and explicit registrations
    // at their existing output positions.
    const band = fixedConditions(conditions, config, 'resource').map((c) => [c.kind, c.query]);
    const key = JSON.stringify([kind, name, layer, band]);
    const owners = families.get(key) ?? new Map<string, Position[]>();
    families.set(key, owners);
    // Identical definitions collapse at the last authored occurrence per owner.
    const last = new Map<string, number>();
    for (const { moduleId, offset } of origins) {
      last.set(moduleId, Math.max(last.get(moduleId) ?? 0, offset));
    }
    for (const [moduleId, offset] of last) {
      const positions = owners.get(moduleId) ?? [];
      positions.push({ index, offset, conditions, slot: 1, shared: last.size > 1 });
      owners.set(moduleId, positions);
    }
  }

  const output = [...blocks];
  for (const owners of families.values()) {
    // Only an unconditional @property can be shared across owners. Each owner
    // can independently require its conditional blocks before or after it.
    const before: number[] = [],
      after: number[] = [];
    let shared: number | undefined;
    for (const [, positions] of [...owners].sort(([a], [b]) => compareCodeUnits(a, b))) {
      if (
        positions.length < 2 ||
        !positions.some((p) => p.conditions.some((c) => c.kind === 'media'))
      ) {
        continue;
      }
      const indices = positions.map((p) => p.index);
      orderPositions(positions, config);
      const pivot = positions.findIndex((p) => p.shared);
      if (pivot < 0) {
        indices.forEach((index, i) => {
          output[index] = blocks[positions[i]!.index]!;
        });
      } else {
        shared = positions[pivot]!.index;
        before.push(...positions.slice(0, pivot).map((p) => p.index));
        after.push(...positions.slice(pivot + 1).map((p) => p.index));
      }
    }
    if (shared !== undefined) {
      const ordered = [...before, shared, ...after];
      [...ordered]
        .sort((a, b) => a - b)
        .forEach((index, i) => {
          output[index] = blocks[ordered[i]!]!;
        });
    }
  }
  return output;
}
