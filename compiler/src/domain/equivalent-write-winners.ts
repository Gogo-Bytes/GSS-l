import { localEffectKeys } from './atomization-writes.js';
import { mixedCustomPropertyKeys, propertyNameKey } from './custom-property-names.js';

type Writer = {
  rule: { selectorListGuard?: string | undefined; sourceOrdinal: number };
  specificity: number;
  declarations: readonly { property: string; important: boolean }[];
};

/** The conflict check compares equivalent bindings as before. Only prune for emission
 * among writes with the same list validity: a browser may discard one entire list. */
export function equivalentWriteWinners<I extends Writer>(group: readonly I[]) {
  const writes = group.flatMap((instance) =>
    instance.declarations.map((declaration, index) => ({ instance, declaration, index }))
  );
  const winners = (byList: boolean) => {
    const effects = new Map<string, (typeof writes)[number]>();
    for (const write of writes) {
      const { instance, declaration, index } = write;
      for (const effect of localEffectKeys(declaration.property)) {
        const key = byList ? JSON.stringify([instance.rule.selectorListGuard, effect]) : effect;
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
    return new Set(effects.values());
  };
  const mixed = mixedCustomPropertyKeys(writes.map((w) => w.declaration));
  const all = winners(false);
  const perList = group.some((i) => i.rule.selectorListGuard !== group[0]!.rule.selectorListGuard)
    ? winners(true)
    : all;
  const result = new Map(
    group.map((i) => [i, { admitted: [] as number[], emitted: [] as number[] }])
  );
  for (const write of writes) {
    const selected = result.get(write.instance)!;
    if (all.has(write)) {
      selected.admitted.push(write.index);
    }
    if (perList.has(write) || mixed.has(propertyNameKey(write.declaration.property))) {
      selected.emitted.push(write.index);
    }
  }
  return result;
}
