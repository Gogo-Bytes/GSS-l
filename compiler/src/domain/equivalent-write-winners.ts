import { localEffectKeys } from './atomization-writes.js';
import { mixedCustomPropertyKeys, propertyNameKey } from './custom-property-names.js';

type Writer = {
  rule: { selectorListGuard?: string | undefined; sourceOrdinal: number };
  specificity: number;
  declarations: readonly { property: string; important: boolean }[];
};

export function equivalentWriteWinners<I extends Writer>(group: readonly I[]) {
  const writes = group.flatMap((instance) =>
    instance.declarations.map((declaration, index) => ({ instance, declaration, index }))
  );
  const effects = new Map<string, (typeof writes)[number]>();
  for (const write of writes) {
    const { instance, declaration, index } = write;
    for (const effect of localEffectKeys(declaration.property)) {
      // Browsers can discard an entire selector list if one branch is invalid.
      const key = JSON.stringify([instance.rule.selectorListGuard, effect]);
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
  const winners = new Set(effects.values());
  const mixed = mixedCustomPropertyKeys(writes.map((w) => w.declaration));
  const result = new Map(group.map((i) => [i, [] as number[]]));
  for (const write of writes) {
    if (winners.has(write) || mixed.has(propertyNameKey(write.declaration.property))) {
      result.get(write.instance)!.push(write.index);
    }
  }
  return result;
}
