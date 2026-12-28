import { expect, it } from 'vitest';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';
import { createGssCompilerSession } from '../src/index.js';
import {
  createReadableAtomicName,
  type PureDeclarationIdentity
} from '../src/domain/readable-name.js';

function compile(source: string, options = {}) {
  const session = createGssCompilerSession({ projectRoot: '/project', ...options });
  const result = session.replaceStylesheet({ id: '/project/a.gss', source });
  expect(result.committed).toBe(true);
  return { session, result, snapshot: session.finalize() };
}

it('keeps same-rule alternatives for unexpanded shorthands on every local subject', () => {
  for (const selector of ['.a', '.a[x]', '.p > .a', '.a::before', '.a:has(i)']) {
    const source = `${selector}{background-color:red;background:contrast-color(white)}`;
    const { snapshot } = compile(source);
    expect(snapshot.css, selector).toMatch(
      /background-color: red;[\s\S]*background: contrast-color\(white\);/
    );
  }
  const { snapshot } = compile(
    '.a{padding-left:17px;padding:calc(1px * sibling-count())!important}' +
      '.b{border-left-color:red;border-color:blue;border:1px solid contrast-color(white)}'
  );
  expect(snapshot.css).toContain('padding-left: 17px;');
  expect(snapshot.css).toContain('padding: calc(1px * sibling-count()) !important;');
  expect(snapshot.css).toMatch(
    /border-left-color: red;[\s\S]*border-color: blue;[\s\S]*border: 1px solid contrast-color/
  );
  const sides = ['top', 'right', 'bottom', 'left']
    .map((side) => `border-${side}:1px solid contrast-color(white)`)
    .join(';');
  expect(compile(`.a{border-color:red;${sides}}`).snapshot.css).toContain('border-color: red;');
  expect(compile('.a{padding-left:17px;padding:4px}').snapshot.css).not.toContain('17px');
  expect(compile('.a{background-color:red}.a{background:blue}').snapshot.css).not.toContain('red;');
});

it('keeps the spelling, order and source of each write to the same custom property', () => {
  const escaped = String.raw`--t\6fne`;
  for (const names of [
    ['--tone', escaped, '--tone'],
    [escaped, '--tone', escaped]
  ]) {
    const declarations = names.map((name, i) => `${name}:${['.25', '.5', '.75'][i]};`);
    const source = `.card{\n${declarations.join('\n')}\n}`;
    const { session, result, snapshot } = compile(source);
    expect(result.module?.compilationMode).toBe('atomic');
    expect(snapshot.manifest.rules).toMatchObject([
      { property: names[2], value: '.75', fallbackValues: ['.25', '.5'] }
    ]);
    const physical = declarations.map((d) => d.replace(':', ': '));
    expect(snapshot.css).toContain(physical.join('\n  '));
    for (const [i, decl] of physical.entries()) {
      const line = snapshot.css.split('\n').findIndex((s) => s.includes(decl)) + 1;
      expect(
        originalPositionFor(new TraceMap(snapshot.sourceMap), { line, column: 2 })
      ).toMatchObject({ source: 'a.gss', line: i + 2, column: 0 });
    }
    expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
    expect(session.replaceStylesheet({ id: '/project/a.gss', source: '.card{' }).committed).toBe(
      false
    );
    expect(session.finalize()).toEqual(snapshot);
    const withTarget = compile(source, { compatibilityTargetStages: [{ chrome: '120' }] });
    expect(withTarget.result.module).toMatchObject({
      compilationMode: 'atomic',
      fallbackReasons: []
    });
  }
});

it('keeps the case of a custom property with an escaped leading dash in atomic mode', () => {
  for (const target of [false, true]) {
    for (const deep of [false, true]) {
      const config = target ? { compatibilityTargetStages: [{ chrome: '120' }] } : {};
      for (const name of [
        String.raw`\--Tone`,
        String.raw`-\-Tone`,
        String.raw`\2d -Tone`,
        String.raw`\2d \2d Tone`
      ]) {
        const rule = deep ? '.panel .card' : '.card';
        const source = `${rule}{\n--tone:.2;\n${name}:.4;\nopacity:var(--Tone,.8)\n}`;
        const { result, snapshot } = compile(source, config);
        expect(result.module?.compilationMode).toBe('atomic');
        const physical = `${target ? '--Tone' : name}: .4;`;
        expect(snapshot.css).toContain(physical);
        const line = snapshot.css.split('\n').findIndex((s) => s.includes(physical)) + 1;
        expect(
          originalPositionFor(new TraceMap(snapshot.sourceMap), { line, column: 2 })
        ).toMatchObject({ source: 'a.gss', line: 3, column: 0 });
        expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
      }
    }
  }
});

it.each([String.raw`--Tone\ `, String.raw`\--Tone\ `, String.raw`--Tone\20`])(
  'publishes the whole name and its original declaration for %j',
  (name) => {
    for (const target of [false, true]) {
      const reference = name.includes('\u00a0') ? '--T\u00a0one' : String.raw`--Tone\ `;
      const source = `.card{\r\n--Tone:.2;\r\n${name}:.4;\r\nopacity:var(${reference},.8)}`;
      const { result, snapshot, session } = compile(
        source,
        target ? { compatibilityTargetStages: [{ chrome: '120' }] } : {}
      );
      const physical = `${target ? reference : name}: .4;`;
      const line = snapshot.css.split('\n').findIndex((s) => s.includes(physical)) + 1;
      expect(line).toBeGreaterThan(0);
      expect(
        originalPositionFor(new TraceMap(snapshot.sourceMap), { line, column: 2 })
      ).toMatchObject({ source: 'a.gss', line: 3, column: 0 });
      expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
      expect(
        session.replaceStylesheet({ id: '/project/a.gss', source: '.invalid{' })
      ).toMatchObject({ committed: false, generation: result.generation });
      expect(session.finalize()).toEqual(snapshot);
    }
  }
);

it('keeps both source locations when adjacent writes have one admission key but different custom-property case', () => {
  for (const deep of [false, true]) {
    for (const target of [false, true]) {
      const source =
        (deep ? '.p .card' : '.card') +
        String.raw`{
\--Tone:.4!important;
\--tone:.4!important;
}`;
      const { snapshot } = compile(
        source,
        target ? { compatibilityTargetStages: [{ chrome: '120' }] } : {}
      );
      const map = new TraceMap(snapshot.sourceMap);
      for (const [i, name] of ['--Tone', '--tone'].entries()) {
        const spelling = target ? name : '\\' + name;
        const line =
          snapshot.css.split('\n').findIndex((s) => s.trim() === `${spelling}: .4 !important;`) + 1;
        expect(line).toBeGreaterThan(0);
        expect(originalPositionFor(map, { line, column: 2 })).toMatchObject({
          source: 'a.gss',
          line: i + 2,
          column: 0
        });
      }
    }
  }
});

it('does not manufacture adjacent fallbacks by removing an intervening invalid padding', () => {
  const escaped = String.raw`--t\6fne`;
  const custom = compile(`.a{--tone:.25;padding:-1px;${escaped}:.75}`).snapshot.manifest.rules;
  expect(custom.map((r) => [r.property, r.value, r.fallbackValues])).toEqual([
    ['--tone', '.25', undefined],
    [escaped, '.75', undefined]
  ]);
  const unrelated = compile(`.a{${escaped}:1;display:block;padding:-1px;display:flex}`).snapshot
    .manifest.rules;
  expect(
    unrelated.filter((r) => r.property === 'display').map((r) => [r.value, r.fallbackValues])
  ).toEqual([
    ['block', undefined],
    ['flex', undefined]
  ]);
});

it('atomizes custom property spelling variations and coactive pseudo-elements cleanly in V2', () => {
  const escaped = String.raw`--t\6fne`;
  for (const target of [false, true]) {
    const options = target ? { compatibilityTargetStages: [{ chrome: '120' }] } : {};
    const interleaved = `.a{--tone:.25;order:1;${escaped}:.75;opacity:var(--tone)}`;
    expect(compile(interleaved, options).result.module?.compilationMode).toBe('atomic');
    const pseudo = `.a:focus::before{${escaped}:.75}.a:hover::before{--tone:.25}`;
    expect(compile(pseudo, options).result.module?.compilationMode).toBe('atomic');
    expect(
      compile(interleaved.replace(escaped, '--tone'), options).result.module?.compilationMode
    ).toBe('atomic');
    expect(compile(pseudo.replace(escaped, '--tone'), options).result.module?.compilationMode).toBe(
      'atomic'
    );
  }
});

it('groups escaped and plain important fallbacks identically, including with compatibility targets', () => {
  for (const options of [{}, { compatibilityTargetStages: [{ chrome: '120' }] }]) {
    const compileWith = (priority: string) =>
      compile(
        `.card{opacity:.3 ${priority};opacity:var(--fade,.4)!important}.card{opacity:.8}`,
        options
      );
    const plain = compileWith('!important'),
      escaped = compileWith(String.raw`!\69mportant`);
    expect(escaped.result.diagnostics).toEqual([]);
    expect(escaped.result.module?.compilationMode).toBe('atomic');
    expect(escaped.snapshot.css).toBe(plain.snapshot.css);
    expect(escaped.snapshot.manifest.rules).toMatchObject([
      { property: 'opacity', value: 'var(--fade,.4)', fallbackValues: ['.3'], important: true }
    ]);
  }
});

it.each([
  '@font-face{font-family:Demo PRIORITY;src:local(Demo)}',
  '@keyframes pulse{to{opacity:.4 PRIORITY}}',
  '@property --fade{syntax:"<number>";inherits:false;initial-value:.4 PRIORITY}'
])('handles escaped priority identically to plain priority in %s without blocking', (resource) => {
  const { session } = compile('.card{opacity:.4}');
  const update = (priority: string) =>
    session.replaceStylesheet({
      id: '/project/a.gss',
      source: resource.replace('PRIORITY', priority)
    });
  const plain = update('!important');
  expect(plain.committed).toBe(true);
  expect(update(String.raw`!\69mportant`).committed).toBe(true);
});

it('emits an adjacent fallback sequence as one atomic class without losing order or duplicates', () => {
  const { result, snapshot } = compile('.a { display: block; display: flex; display: flex; }');
  expect(result.module?.compilationMode).toBe('atomic');
  expect(snapshot.report.rules).toBe(1);
  expect(result.module?.scopeSchema.exports.a?.selfClassName.split(' ')).toHaveLength(1);
  expect(snapshot.css).toContain('display: block;\n  display: flex;\n  display: flex;');
});

it('distinguishes the full ordered group from its last value and reuses identical groups', () => {
  const { session, snapshot } = compile(
    '.a { display: block; display: flex; } .b { display: block; display: flex; } .c { display: flex; }'
  );
  const exports = session.getScopeSchema('/project/a.gss')!.exports;
  expect(exports.a!.selfClassName).toBe(exports.b!.selfClassName);
  expect(exports.a!.selfClassName).not.toBe(exports.c!.selfClassName);
  expect(snapshot.report.rules).toBe(2);
  const first = compile('.a { display: block; display: flex; }').snapshot.manifest.rules[0]!
    .className;
  const reversed = compile('.a { display: flex; display: block; }').snapshot.manifest.rules[0]!
    .className;
  expect(first).not.toBe(reversed);
});

it.each(['.a', '.a:focus', '.panel[x] > .a', '.panel[x] .a'])(
  'keeps interleaved writes, locations and atomic mode for %s',
  (selector) => {
    const source = `${selector}{margin:1px;margin-left:9px;margin:var(--size)}`;
    const { snapshot, result } = compile(source, { atomizationFallback: 'error' });
    expect(result.module?.compilationMode).toBe('atomic');
    expect(
      snapshot.manifest.rules.map((r) => [r.property, r.value, r.origins[0]!.range.start])
    ).toEqual([
      ['margin', '1px', source.indexOf('margin:1px')],
      ['margin-left', '9px', source.indexOf('margin-left')],
      ['margin', 'var(--size)', source.indexOf('margin:var')]
    ]);
  }
);

it.each([
  '.icon::before{content:"•";margin-left:17px}',
  '.a:has(> .child){width:7px}',
  '.a :global(.tag){width:7px}'
])('keeps local alternatives alongside %s', (other) => {
  for (const reverse of [false, true]) {
    const local = '.a{margin:1px;margin-left:9px;margin:gss-unsupported}';
    const { snapshot } = compile(reverse ? other + local : local + other, {
      atomizationFallback: 'error'
    });
    expect(
      snapshot.manifest.rules
        .filter((r) => ['1px', '9px', 'gss-unsupported'].includes(r.value))
        .map((r) => r.value)
    ).toEqual(['1px', '9px', 'gss-unsupported']);
    expect(snapshot.css).toContain(other.includes('before') ? '17px' : '7px');
  }
});

it.each([
  '.a :global(.tag){margin-inline-start:3px}',
  '.a :global(.tag){width:7px}.bridge{width:9px;margin-bottom:3px}'
])('orders connected element writes cleanly without GSS1204 blocking: %s', (other) => {
  const base = '.a{margin:1px;color:red;margin:2px}';
  const { result, snapshot } = compile(base + other);
  expect(result).toMatchObject({ committed: true, diagnostics: [] });
  expect(
    snapshot.manifest.rules.filter((r) => r.property === 'margin').map((r) => r.value)
  ).toEqual(['1px', '2px']);
});

it.each(['.a::before', '.a::after', '.panel .a:focus::before', '.a::placeholder'])(
  'retains interleaved writes on %s',
  (selector) => {
    const source = `${selector}{color:red;display:block;color:gss-unsupported}`;
    const { snapshot } = compile(source, { atomizationFallback: 'error' });
    expect(
      snapshot.manifest.rules
        .filter((r) => r.property === 'color')
        .map((r) => [r.value, r.origins[0]!.range.start])
    ).toEqual([
      ['red', source.indexOf('color:red')],
      ['gss-unsupported', source.indexOf('color:gss-unsupported')]
    ]);
    expect(
      snapshot.manifest.rules.find((r) => r.property === 'display')?.origins[0]!.range.start
    ).toBe(source.indexOf('display:block'));
  }
);

it.each(['.box:has(> .child)', '.box:has(> .child, > .alt)', '.box:has(> .child):has(+ .alt)'])(
  'retains all observed writes and their source offsets on %s',
  (selector) => {
    const source = `${selector}{margin:1px;margin-left:9px;margin:gss-unsupported}`;
    const { snapshot } = compile(source, { atomizationFallback: 'error' });
    for (const branch of new Set(snapshot.manifest.rules.map((r) => r.selector))) {
      expect(
        snapshot.manifest.rules
          .filter((r) => r.selector === branch)
          .map((r) => [r.value, r.origins[0]!.range.start])
      ).toEqual([
        ['1px', source.indexOf('margin:1px')],
        ['9px', source.indexOf('margin-left')],
        ['gss-unsupported', source.indexOf('margin:gss-unsupported')]
      ]);
    }
    expect(snapshot.css).toContain(':has(');
  }
);

it.each(['.a{margin-left:4px}', '.a{margin:3px;color:red;margin:gss-unsupported}'])(
  'compiles mixed local/observed writes with all:unset cleanly via order slots: %s',
  (local) => {
    const source = '.a:has(> .b){margin:1px;margin-left:9px;margin:2px}' + local + '.a{all:unset}';
    const { result } = compile(source);
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
  }
);

it('orders pseudo-element state ties cleanly via order slots without GSS1205', () => {
  const source =
    '.a:focus::before{color:red;display:block;color:gss-unsupported}.a:hover::before{color:blue}';
  const { result, snapshot } = compile(source);
  expect(result).toMatchObject({ committed: true, diagnostics: [] });
  expect(snapshot.manifest.rules.filter((r) => r.property === 'color').map((r) => r.value)).toEqual(
    ['red', 'gss-unsupported', 'blue']
  );
});

it('orders non-adjacent repetitions across all:unset in mixed modules without GSS1204', () => {
  const source =
    '.a{display:block;color:red;display:flex}.a::before{margin:1px;all:unset;margin:2px}';
  const { result, snapshot } = compile(source);
  expect(result.diagnostics).toEqual([]);
  expect(
    snapshot.manifest.rules.filter((r) => r.property === 'margin').map((r) => r.value)
  ).toEqual(['1px', '2px']);
});

it.each(['.editor:global(.active)', '.editor :global(.active)', '.editor :global([data-active])'])(
  'keeps interleaved external writes on the authored subject: %s',
  (selector) => {
    const source = `${selector}{margin:1px;margin-left:9px;margin:gss-unsupported}`;
    const { result, snapshot } = compile(source, { atomizationFallback: 'error' });
    expect(result.module?.compilationMode).toBe('atomic');
    expect(Object.keys(result.module!.scopeSchema.exports)).toEqual(['editor']);
    expect(result.module!.scopeSchema.exports.editor!.targets).toEqual({});
    expect(snapshot.manifest.rules.map((r) => [r.value, r.origins[0]!.range.start])).toEqual([
      ['1px', source.indexOf('margin:1px')],
      ['9px', source.indexOf('margin-left')],
      ['gss-unsupported', source.indexOf('margin:gss-unsupported')]
    ]);
  }
);

it.each(['', ' '])(
  'orders competing external branches, including non-adjacent alternatives (separator %j)',
  (space) => {
    const a = `.editor${space}:global(.a){margin:1px;margin-left:9px;margin:gss-unsupported}`;
    const b = `.editor${space}:global(.b){margin-left:3px}`;
    for (const reverse of [false, true]) {
      const { result, snapshot } = compile(reverse ? b + a : a + b, {
        atomizationFallback: 'error'
      });
      expect(Object.keys(result.module!.scopeSchema.exports)).toEqual(['editor']);
      expect(snapshot.manifest.rules.map((r) => r.value)).toEqual(
        reverse
          ? ['3px', '1px', '9px', 'gss-unsupported']
          : ['1px', '9px', 'gss-unsupported', '3px']
      );
    }
  }
);

it('orders independent external fallbacks alongside local logical properties cleanly', () => {
  const base = '.editor :global(.active){margin:1px;margin-left:9px;margin:2px}';
  const { result } = compile(base + '.other{margin-inline-start:4px}');
  expect(result).toMatchObject({ committed: true, diagnostics: [] });
});

it('orders non-adjacent writes across all:unset cleanly via order slots', () => {
  const { result, snapshot } = compile('.a { color: red; all: unset; color: blue; }');
  expect(result).toMatchObject({ committed: true, diagnostics: [] });
  expect(snapshot.manifest.rules.map((r) => [r.property, r.value])).toEqual([
    ['color', 'red'],
    ['all', 'unset'],
    ['color', 'blue']
  ]);
});

it('keeps the surviving box longhand and its origin in either order, including compatibility builds', () => {
  for (const options of [{}, { compatibilityTargetStages: [{ chrome: '120' }] }]) {
    for (const value of ['1px\u00a02px', '\u00a01px', '1px\u2028']) {
      const bad = `margin:${value}!important`,
        good = 'margin-left:9px';
      for (const declarations of [`${good};${bad}`, `${bad};${good}`]) {
        const source = `.box{${declarations}}`;
        const { result, snapshot } = compile(source, options);
        expect(result.module?.compilationMode).toBe('atomic');
        expect(
          snapshot.manifest.rules.map((r) => [r.property, r.value, r.origins[0]!.range.start])
        ).toEqual([['margin-left', '9px', source.indexOf(good)]]);
      }
    }
  }
});

it('does not introduce a logical/physical conflict for padding containing a non-CSS separator', () => {
  const { result, snapshot } = compile('.box{padding-inline-start:9px;padding:1px\u00a0-2px}');
  expect(result.diagnostics).toEqual([]);
  expect(snapshot.manifest.rules.map((rule) => rule.property)).toEqual(['padding-inline-start']);
});

it('discards provably invalid non-CSS whitespace box shorthands while preserving valid margin-left and compatibility sequences', () => {
  const writes = 'margin-left:9px;margin:1px\u00a02px;flex-direction:column';
  for (const selector of ['.box', '.p .box']) {
    const { result, snapshot } = compile(`${selector}{${writes}}`, {
      compatibilityTargetStages: [{ safari: '6' }]
    });
    expect(result.module?.compilationMode).toBe('atomic');
    expect(snapshot.css).toContain('margin-left: 9px;');
    expect(snapshot.css).toContain('-webkit-box-orient: vertical;');
  }
});

it('retains importance and keeps shorthand fallback groups unexpanded', () => {
  const { snapshot } = compile(
    '.a { margin: 1px !important; margin: 2px !important; margin-left: 3px; }'
  );
  expect(snapshot.css).toContain('margin: 1px !important;\n  margin: 2px !important;');
  expect(snapshot.css).not.toContain('margin-top');
});

it('retains all alternatives in atomic fallback groups including unknown properties', () => {
  const { result, snapshot } = compile(
    '.a { future-paint: one; future-paint: two; color: red; color: blue; }'
  );
  expect(result.module?.compilationMode).toBe('atomic');
  expect(snapshot.css).toContain('future-paint: one;\n  future-paint: two;');
  expect(snapshot.css).toContain('color: red;\n  color: blue;');
});

it.each(['.a:hover', '.a + .b', '.a:has(> .b)', '.a::before', '.a :global(.external)'])(
  'retains fallback groups through the existing selector path %s',
  (selector) => {
    const { snapshot } = compile(`${selector} { display: block; display: flex; }`);
    expect(snapshot.report.rules).toBe(1);
    expect(snapshot.css).toContain('display: block;\n  display: flex;');
    expect(snapshot.manifest.rules[0]).toMatchObject({ fallbackValues: ['block'], value: 'flex' });
  }
);

it('preserves each alternative through host compatibility stages', () => {
  const { result, snapshot } = compile('.a { display: block; display: flex; }', {
    compatibilityTargetStages: [{ safari: '6' }]
  });
  expect(result.module?.compilationMode).toBe('atomic');
  expect(snapshot.css).toContain('display: -webkit-box;');
  expect(snapshot.css.indexOf('display: block;')).toBeLessThan(
    snapshot.css.indexOf('display: -webkit-box;')
  );
  expect(snapshot.css.indexOf('display: -webkit-box;')).toBeLessThan(
    snapshot.css.indexOf('display: flex;')
  );
});

it('binds assets in every alternative and separates prefix-only identity changes', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source = '.a { background-image: url(old.svg); background-image: url(new.svg); }';
  const replace = (identity: string) =>
    session.replaceStylesheet({
      id: '/project/a.gss',
      source,
      assetReferences: [
        { kind: 'asset', url: 'old.svg', identity },
        { kind: 'asset', url: 'new.svg', identity: 'new' }
      ]
    });
  expect(replace('old').committed).toBe(true);
  const before = session.getScopeSchema('/project/a.gss')!.exports.a!.selfClassName;
  const snapshot = session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}.svg` });
  expect(snapshot.css).toContain(
    'background-image: url("/out/old.svg");\n  background-image: url("/out/new.svg");'
  );
  expect(snapshot.manifest.rules[0]?.fallbackValues).toEqual(['url("/out/old.svg")']);
  expect(replace('other').committed).toBe(true);
  expect(session.getScopeSchema('/project/a.gss')!.exports.a!.selfClassName).not.toBe(before);
});

it('normalizes keyframe references in every alternative independently of naming mode', () => {
  const source =
    '@keyframes spin { to { opacity: 0; } } .a { animation-name: spin; animation-name: none; }';
  const dev = compile(source).snapshot;
  const prod = compile(source, { namingMode: 'production' }).snapshot;
  expect(dev.manifest.rules[0]!.className.slice(-8)).toBe(
    prod.manifest.rules[0]!.className.slice(1)
  );
  expect(prod.css).toContain(
    `animation-name: ${prod.manifest.resources[0]!.name};\n  animation-name: none;`
  );
});

it('separates complete fallback identity without conflating opaque text and assets', () => {
  const identity: PureDeclarationIdentity = {
    layer: null,
    condition: 'base',
    state: 'self',
    property: 'background-image',
    value: 'none',
    important: false,
    fallbackValues: [{ value: 'url(a.svg)' }, { value: '["",{"asset":"a"},""]', assetValue: true }]
  };
  expect(createReadableAtomicName(identity)).not.toBe(
    createReadableAtomicName({
      ...identity,
      fallbackValues: [...identity.fallbackValues!].reverse()
    })
  );
});

it('retains each origin and maps shared groups to the deterministic primary source', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  expect(
    session.replaceStylesheet({
      id: '/project/z.gss',
      source: '\n\n.z { display:block; display:flex; }'
    }).committed
  ).toBe(true);
  expect(
    session.replaceStylesheet({
      id: '/project/a.gss',
      source: '.a {\n display:block;\n display:flex;\n}'
    }).committed
  ).toBe(true);
  const snapshot = session.finalize();
  expect(snapshot.report.rules).toBe(1);
  expect(snapshot.manifest.rules[0]!.origins.map((origin) => origin.moduleId)).toEqual([
    'a.gss',
    'z.gss'
  ]);
  const lines = snapshot.css.slice(0, snapshot.css.indexOf('display: block')).split('\n');
  expect(
    originalPositionFor(new TraceMap(snapshot.sourceMap), {
      line: lines.length,
      column: lines.at(-1)!.length
    })
  ).toMatchObject({ source: 'a.gss', line: 2, column: 1 });
});

it('maps each alternative to its own original declaration', () => {
  const source = '.a {\n display: block;\n display: flex;\n}';
  const { snapshot } = compile(source);
  const map = new TraceMap(snapshot.sourceMap);
  for (const [needle, line] of [
    ['display: block', 2],
    ['display: flex', 3]
  ] as const) {
    const before = snapshot.css.slice(0, snapshot.css.indexOf(needle)).split('\n');
    expect(
      originalPositionFor(map, { line: before.length, column: before.at(-1)!.length })
    ).toMatchObject({ source: 'a.gss', line, column: 1 });
  }
});
