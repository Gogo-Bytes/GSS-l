import mdn from 'mdn-data';
import { expect, it, vi } from 'vitest';
import * as legacy from '../../compiler/src/domain/property-effects.ts';
import { createGssCompilerSession as production } from '../../compiler/src/index.ts';

it('preserves declaration facts and public session results with the shadow write query', async () => {
  const names = [...new Set([...Object.keys(mdn.css.properties), ...legacy.PROPERTY_EFFECT_SHORTHANDS, 'future-paint', '--Tone'])].sort();
  for (const name of [...names, '--tone', '__proto__', 'constructor']) {
    const old = legacy.classifyPropertyEffect(name);
    expect(legacy.knownPropertyWrites(name), name).toEqual(old.kind === 'unknown' ? undefined : old.effects);
  }
  expect(legacy.knownPropertyWrites('word-wrap')).toEqual(['overflow-wrap']);
  expect(legacy.knownPropertyWrites('future-paint')).toBeUndefined();
  expect(legacy.knownPropertyWrites('--Tone')).toEqual(['--Tone']);

  const lookup = vi.fn(legacy.knownPropertyWrites);
  vi.resetModules();
  vi.doMock('../../compiler/src/domain/property-effects.ts', () => ({ ...legacy,
    isRegisteredPropertyEffect: p => lookup(p) !== undefined,
    // Preserve legacy name keys only for existing ordering callers, not as proof of a known effect.
    effectsOfProperty: p => lookup(p) ?? [p],
    classifyPropertyEffect: p => {
      const effects = lookup(p);
      if (!effects) return { kind: 'unknown', effects: [] };
      return { kind: p.startsWith('--') ? 'custom-property' : effects.length > 1 ? 'shorthand' : 'longhand', effects };
    }
  }));
  try {
    const { createGssCompilerSession: shadow } = await import('../../compiler/src/index.ts');
    const compile = (create, source) => {
      const session = create({ projectRoot: '/p', namingMode: 'production' });
      const update = session.replaceStylesheet({ id: '/p/A.gss', source });
      return [update, session.finalize()];
    };
    for (const source of [...names.map(p => `.box{${p}:initial}.box{${p}:var(--v)}`),
      '.box{margin:var(--space);margin-left:9px}', '.box{margin-left:1px;margin-inline-start:9px}',
      '.root[x] > .box{color:red}.box::before{color:blue}', '.box{color:red;all:unset;color:blue}']) {
      lookup.mockClear();
      const baseline = compile(production, source);
      expect(lookup).not.toHaveBeenCalled();
      expect(compile(shadow, source), source).toEqual(baseline);
      expect(lookup, source).toHaveBeenCalled();
    }
  } finally {
    vi.doUnmock('../../compiler/src/domain/property-effects.ts');
    vi.resetModules();
  }
});
