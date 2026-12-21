import { localEffectKeys } from './atomization-writes.js';
import { mixedCustomPropertyKeys, propertyNameKey } from './custom-property-names.js';

type Writer = {
  rule: { selectorListGuard?: string | undefined; sourceOrdinal: number };
  specificity: number;
  declarations: readonly { property: string; important: boolean }[];
};

export function equivalentWriteWinners<I extends Writer>(group: readonly I[]) {
  const writes = group.flatMap((instance) =>
    instance.declarations.map((declaration, index) => ({
      instance,
      declaration,
      index,
      // An unsupported branch can invalidate a whole selector list.
      keys: localEffectKeys(declaration.property).map((effect) =>
        JSON.stringify([instance.rule.selectorListGuard, effect])
      )
    }))
  );
  const effects = new Map<string, (typeof writes)[number]>();
  for (const write of writes) {
    const { instance, declaration, index } = write;
    for (const key of write.keys) {
      const other = effects.get(key);
      if (
        !other ||
        (Number(declaration.important) - Number(other.declaration.important) ||
          instance.specificity - other.instance.specificity ||
          instance.rule.sourceOrdinal - other.instance.rule.sourceOrdinal ||
          index - other.index) > 0
      ) {
        effects.set(key, write);
      }
    }
  }
  const mixed = mixedCustomPropertyKeys(writes.map((w) => w.declaration));
  const result = new Map(group.map((i) => [i, [] as number[]]));
  for (const write of writes) {
    // Only the browser can decide whether an unexpanded shorthand parses.
    // Equal write sets (aliases) and safe expansion keep their usual pruning.
    const survives = write.keys.some((key) => {
      const winner = effects.get(key)!;
      return (
        winner === write ||
        (winner.instance === write.instance &&
          winner.keys.some((effect) => !write.keys.includes(effect)))
      );
    });
    if (survives || mixed.has(propertyNameKey(write.declaration.property))) {
      result.get(write.instance)!.push(write.index);
    }
  }
  return result;
}
