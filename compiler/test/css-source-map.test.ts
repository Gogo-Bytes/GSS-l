import { expect, it } from 'vitest';
import postcss from 'postcss';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';
import { createGssCompilerSession } from '../src/index.js';

it('maps a value starting with NBSP to the character itself', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source = '.card{--name: \u00a0tone}';
  expect(session.replaceStylesheet({ id: '/project/card.gss', source }).committed).toBe(true);
  const { css, sourceMap } = session.finalize();
  expect(
    originalPositionFor(new TraceMap(sourceMap), generatedPosition(css, '\u00a0tone;'))
  ).toMatchObject({ source: 'card.gss', line: 1, column: source.indexOf('\u00a0') });
});

function generatedPosition(css: string, token: string, occurrence = 0) {
  let index = -1;
  for (let i = 0; i <= occurrence; i++) {
    index = css.indexOf(token, index + 1);
  }
  expect(index).toBeGreaterThanOrEqual(0);
  const lines = css.slice(0, index).split('\n');
  return { line: lines.length, column: lines.at(-1)!.length };
}

it('maps an import after a layer statement and nested scope declarations back to their original lines', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source = [
    '@layer cards, theme;',
    '@import "./theme.css" layer(theme);',
    '@layer cards { .card { color: red } }',
    '.panel { @scope (&) {',
    '  color: green;',
    '  opacity: .5;',
    '  @media all { @supports (display:grid) {',
    '    padding: 3px;',
    '  } }',
    '} }'
  ].join('\n');
  expect(session.replaceStylesheet({ id: '/project/T.gss', source }).diagnostics).toEqual([]);
  const { css, sourceMap } = session.finalize();
  expect(css).toMatch(/^@layer cards, theme;\s+@import ".\/theme.css" layer\(theme\);/);
  const map = new TraceMap(sourceMap);
  for (const [text, line, column] of [
    ['@import', 2, 0],
    ['color: green', 5, 2],
    ['opacity: .5', 6, 2],
    ['padding: 3px', 8, 4]
  ] as const) {
    expect(originalPositionFor(map, generatedPosition(css, text))).toMatchObject({
      source: 'T.gss',
      line,
      column
    });
  }
});

it.each([false, true] as const)(
  'preserves custom property case and declaration origins in atomic CSS (with extra unknown property: %s)',
  (withUnknown) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source =
      '.card { --Brand: red; --brand: red; COLOR: var(--Brand);' +
      (withUnknown ? ' future-paint: blue;' : '') +
      ' }';
    const result = session.replaceStylesheet({ id: '/project/vars.gss', source });
    expect(result.module?.compilationMode).toBe('atomic');
    const snapshot = session.finalize();
    for (const property of ['--Brand', '--brand']) {
      const declaration = property + ': red;';
      expect(
        originalPositionFor(
          new TraceMap(snapshot.sourceMap),
          generatedPosition(snapshot.css, declaration)
        )
      ).toMatchObject({ source: 'vars.gss', line: 1, column: source.indexOf(declaration) });
    }
    expect(snapshot.css).toContain('color: var(--Brand);');
    const rules = snapshot.manifest.rules.filter((rule) => rule.property.startsWith('--'));
    expect(new Set(rules.map((rule) => rule.className)).size).toBe(2);
  }
);

it.each([false, true] as const)(
  'maps the previous winner and both ordinary list branches in atomic output (with logical border: %s)',
  (withBorder) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source =
      '.card { opacity: .8; }\n.card,\n.item[data-mode="on" s] { opacity: .5; }' +
      (withBorder ? '\n.badge { border-inline-start: solid; }' : '');
    expect(
      session.replaceStylesheet({ id: '/project/list.gss', source }).module?.compilationMode
    ).toBe('atomic');
    const { css, sourceMap } = session.finalize();
    const map = new TraceMap(sourceMap);
    for (const [value, occurrence, line] of [
      ['.8', 0, 1],
      ['.5', 0, 3],
      ['.5', 1, 3]
    ] as const) {
      expect(
        originalPositionFor(map, generatedPosition(css, `opacity: ${value};`, occurrence))
      ).toMatchObject({
        source: 'list.gss',
        line,
        column: source.split('\n')[line - 1]!.indexOf('opacity:')
      });
    }
  }
);

it.each([false, true] as const)(
  'maps the escaped important winner to the authored declaration in atomic CSS (with logical border: %s)',
  (withBorder) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const declaration = String.raw`opacity:.4 !\69mportant`;
    const source =
      `\n.card{${declaration}}.card{opacity:.8}` +
      (withBorder ? '.badge{border-inline-start:solid}' : '');
    expect(
      session.replaceStylesheet({ id: '/project/card.gss', source }).module?.compilationMode
    ).toBe('atomic');
    const { css, sourceMap } = session.finalize();
    expect(
      originalPositionFor(
        new TraceMap(sourceMap),
        generatedPosition(css, 'opacity: .4 !important;')
      )
    ).toMatchObject({ source: 'card.gss', line: 2, column: '.card{'.length });
    expect(sourceMap.sourcesContent).toEqual([source]);
  }
);

it.each([false, true] as const)(
  'maps a terminal escaped space to its authored declaration in atomic CSS (with order: %s)',
  (withOrder) => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: [{ chrome: '120' }]
    });
    const source =
      '\uFEFF.card{\r\n  ' +
      String.raw`grid-column-start:slot\ }` +
      (withOrder ? '.unused{order:1}' : '');
    expect(
      session.replaceStylesheet({ id: '/project/grid.gss', source }).module?.compilationMode
    ).toBe('atomic');
    const { css, sourceMap } = session.finalize();
    expect(
      originalPositionFor(
        new TraceMap(sourceMap),
        generatedPosition(css, String.raw`grid-column-start: slot\ ;`)
      )
    ).toMatchObject({ source: 'grid.gss', line: 2, column: 2 });
    expect(sourceMap.sourcesContent).toEqual([source]);
  }
);

it('maps every same-node opacity fallback to its own spelling before and after host serialization', () => {
  const escaped = String.raw`opac\69ty`;
  for (const stages of [undefined, [{ chrome: '120' }]]) {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      ...(stages && { compatibilityTargetStages: stages })
    });
    for (const names of [
      [escaped, 'opacity'],
      ['opacity', escaped]
    ]) {
      const values = ['.8', 'var(--fade)'];
      const source = `.card:global(.active){\n${names.map((name, i) => `  ${name}:${values[i]}!important;`).join('\n')}\n}`;
      expect(session.replaceStylesheet({ id: '/project/card.gss', source }).diagnostics).toEqual(
        []
      );
      const lastGood = session.finalize();
      expect(lastGood.manifest.rules).toMatchObject([
        { property: names[1], value: values[1], fallbackValues: ['.8'], important: true }
      ]);
      expect(lastGood.sourceMap.sourcesContent).toEqual([source]);
      for (const [i, name] of names.entries()) {
        const pos = generatedPosition(
          lastGood.css,
          `${stages ? 'opacity' : name}: ${values[i]} !important;`
        );
        expect(originalPositionFor(new TraceMap(lastGood.sourceMap), pos)).toMatchObject({
          source: 'card.gss',
          line: i + 2,
          column: 2
        });
      }
      expect(
        session.replaceStylesheet({ id: '/project/card.gss', source: source + '.card { broken }' })
      ).toMatchObject({ committed: false, diagnostics: [{ code: 'GSS1001' }] });
      expect(session.finalize()).toEqual(lastGood);
    }
  }
});

it.each([false, true])(
  'maps declarations around opaque URL paths before and after binding (host transform: %s)',
  (target) => {
    const session = createGssCompilerSession({
      projectRoot: '/p',
      ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
    });
    const id = '/p/Card.gss',
      value = String.raw`u\72l(./a[.svg), u\72l(./b[.svg)`;
    const source = `\uFEFF/* 😀 */\r\n@keyframes k{to{\r\n  background-image:${value};\r\n  opacity:.7;}}\r\n.card{\r\n  background-image:${value} !important}`;
    for (const bound of [false, true]) {
      const assetReferences = bound
        ? [
            { kind: 'asset' as const, url: './a[.svg', identity: 'a' },
            { kind: 'asset' as const, url: './b[.svg', identity: 'b' }
          ]
        : [];
      expect(session.replaceStylesheet({ id, source, assetReferences }).committed).toBe(true);
      const { css, sourceMap } = session.finalize({ resolveAssetUrl: (k) => `/img/${k}` });
      const emitted = bound
        ? 'url("/img/a"), url("/img/b")'
        : target
          ? 'url("./a[.svg"), url("./b[.svg")'
          : value;
      for (const [token, line] of [
        [`background-image: ${emitted};`, 3],
        ['opacity: .7;', 4],
        [`background-image: ${emitted} !important;`, 6]
      ] as const) {
        expect(
          originalPositionFor(new TraceMap(sourceMap), generatedPosition(css, token))
        ).toMatchObject({ source: 'Card.gss', line, column: 2 });
      }
      expect(sourceMap.sourcesContent).toEqual([source]);
    }
  }
);

it('matches case-sensitive custom property names in registrations and keyframes', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source =
    '@property --Brand { syntax: "<color>"; inherits: true; initial-value: red; } ' +
    '@keyframes tint { to { --Brand: blue; } } .card { color: var(--Brand); }';
  expect(session.replaceStylesheet({ id: '/project/vars.gss', source }).committed).toBe(true);
  const { css } = session.finalize();
  expect(css).toContain('@property --Brand {');
  expect(css).toContain('--Brand: blue;');
  expect(css).toContain('color: var(--Brand);');
});

it.each([
  '.a::before { content: VALUE; }',
  '.a { future-paint: red; content: VALUE; }',
  '@keyframes pulse { from { content: VALUE; } }'
])('preserves string continuations and maps the declaration under nested wrappers: %s', (body) => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    layers: ['ui'],
    conditions: { media: ['all'] }
  });
  const value = '"A' + String.fromCharCode(92, 10) + 'B"';
  const source = '@layer ui { @media all { ' + body.replace('VALUE', value) + ' } }';
  expect(session.replaceStylesheet({ id: '/project/content.gss', source }).committed).toBe(true);
  const { css, sourceMap } = session.finalize();
  expect(css).toContain('content: ' + value + ';');
  expect(
    originalPositionFor(new TraceMap(sourceMap), generatedPosition(css, 'content:'))
  ).toMatchObject({ source: 'content.gss', line: 1, column: source.indexOf('content:') });
});

it('maps complete keyframe property names when PostCSS splits the escape before the colon', () => {
  const name = String.raw`--Tone\ `;
  const source = `@keyframes pulse{to{\r\n--Tone:.2;\r\n${name}:.4;\r\nbackground-image:url(dot.svg)}}`;
  for (const target of [false, true]) {
    const session = createGssCompilerSession({
      projectRoot: '/p',
      ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
    });
    expect(
      session.replaceStylesheet({
        id: '/p/Card.gss',
        source,
        assetReferences: [{ kind: 'asset', url: 'dot.svg', identity: 'dot' }]
      }).committed
    ).toBe(true);
    const { css, sourceMap } = session.finalize({ resolveAssetUrl: () => '/image.svg' });
    for (const [index, prefix] of ['--Tone: .2', `${name}: .4`, 'background-image:'].entries()) {
      expect(
        originalPositionFor(new TraceMap(sourceMap), generatedPosition(css, prefix))
      ).toMatchObject({ source: 'Card.gss', line: index + 2, column: 0 });
    }
    expect(sourceMap.sourcesContent).toEqual([source]);
  }
});

it('orders distinct Unicode Module origins independent of registration order', () => {
  const ids = ['caf\u00e9.gss', 'cafe\u0301.gss'] as const;
  const origins = (order: readonly string[]) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    for (const id of order) {
      expect(
        session.replaceStylesheet({ id: `/project/${id}`, source: '.card { color: red; }' })
          .committed
      ).toBe(true);
    }
    return session.finalize().manifest.rules[0]!.origins;
  };
  const expected = ids
    .slice()
    .sort()
    .map((moduleId) => ({
      moduleId,
      range: { start: 8, end: 19 }
    }));
  expect(origins(ids)).toEqual(expected);
  expect(origins([...ids].reverse())).toEqual(expected);
});

it('records every contributing declaration when adjacent occurrence versions share one atom in a Module', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source = '.a { color: red; } .b { color: red; }';
  expect(session.replaceStylesheet({ id: '/project/card.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  expect(snapshot.manifest.rules).toHaveLength(1);
  expect(
    originalPositionFor(new TraceMap(snapshot.sourceMap), generatedPosition(snapshot.css, 'color:'))
  ).toMatchObject({
    source: 'card.gss',
    line: 1,
    column: source.indexOf('color:')
  });
  const positions = [...source.matchAll(/color: red;/g)].map((match) => match.index);
  expect(snapshot.manifest.rules.flatMap((rule) => rule.origins)).toEqual(
    positions.map((start) => ({
      moduleId: 'card.gss',
      range: { start, end: start + 'color: red;'.length }
    }))
  );
  expect(snapshot.manifest.rules[0]?.sources).toEqual(['card.gss']);
});

it('maps shared and compatibility-expanded declarations to a stable primary authored origin', () => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    compatibilityTargetStages: [{ safari: '6.0' }]
  });
  const b = '.card { display: flex; }';
  const a = '\r\n.card { display: /*😀*/ flex; }';
  expect(session.replaceStylesheet({ id: '/project/b.gss', source: b }).committed).toBe(true);
  expect(session.replaceStylesheet({ id: '/project/a.gss', source: a }).committed).toBe(true);
  const snapshot = session.finalize();
  expect(snapshot.sourceMap.sources).toEqual(['a.gss']);
  expect(snapshot.sourceMap.sourcesContent).toEqual([a]);
  expect(snapshot.manifest.rules[0]?.sources).toEqual(['a.gss', 'b.gss']);
  expect(snapshot.manifest.rules[0]?.origins).toEqual([
    {
      moduleId: 'a.gss',
      range: {
        start: a.indexOf('display:'),
        end: a.indexOf('display:') + 'display: /*😀*/ flex;'.length
      }
    },
    {
      moduleId: 'b.gss',
      range: { start: b.indexOf('display:'), end: b.indexOf('display:') + 'display: flex;'.length }
    }
  ]);
  const map = new TraceMap(snapshot.sourceMap);
  for (const physical of ['display: -webkit-box;', 'display: -webkit-flex;', 'display: flex;']) {
    expect(originalPositionFor(map, generatedPosition(snapshot.css, physical))).toMatchObject({
      source: 'a.gss',
      line: 2,
      column: a.indexOf('display:') - a.indexOf('\n') - 1
    });
    // A comment before the value prevents a reliable simple-token mapping.
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, physical.slice('display: '.length)))
    ).toMatchObject({
      source: 'a.gss',
      line: 2,
      column: a.indexOf('display:') - a.indexOf('\n') - 1
    });
  }
  session.invalidate('/project/a.gss');
  const remaining = session.finalize();
  expect(remaining.sourceMap.sources).toEqual(['b.gss']);
  expect(remaining.sourceMap.sourcesContent).toEqual([b]);
  expect(remaining.manifest.rules[0]?.origins).toEqual([
    {
      moduleId: 'b.gss',
      range: { start: b.indexOf('display:'), end: b.indexOf('display:') + 'display: flex;'.length }
    }
  ]);
});

it('maps simple atomic physical value starts to the authored value, not the property', () => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    compatibilityTargetStages: [{ safari: '6.0' }]
  });
  const source = '\r\n.card { display: flex; }';
  expect(session.replaceStylesheet({ id: '/project/card.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  for (const physical of ['-webkit-box;', '-webkit-flex;', 'flex;']) {
    expect(originalPositionFor(map, generatedPosition(snapshot.css, physical))).toMatchObject({
      source: 'card.gss',
      line: 2,
      column: source.indexOf('flex;') - source.indexOf('\n') - 1
    });
  }
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'display:'))).toMatchObject({
    source: 'card.gss',
    line: 2,
    column: source.indexOf('display:') - source.indexOf('\n') - 1
  });
});

it('retains global and atomic declaration origins inside nested anonymous layers', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source =
    '@layer outer { @layer {\n  p { opacity: .7; }\n  @media all { .card { color: blue; } }\n} }';
  expect(session.replaceStylesheet({ id: '/project/card.gss', source }).committed).toBe(true);
  const { css, sourceMap } = session.finalize();
  const map = new TraceMap(sourceMap);
  for (const [line, token] of [
    [2, 'opacity: .7;'],
    [3, 'color: blue;']
  ] as const) {
    expect(originalPositionFor(map, generatedPosition(css, token))).toMatchObject({
      source: 'card.gss',
      line,
      column: source.split('\n')[line - 1]!.indexOf(token)
    });
  }
});

it('tracks generated lines through the unmapped layer prelude and media wrapper', () => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    layers: ['base'],
    conditions: { media: ['(min-width: 400px)'] }
  });
  const source = '@layer base { @media (min-width: 400px) { .card { color: red; } } }';
  expect(session.replaceStylesheet({ id: '/project/card.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'color: red;'))).toMatchObject({
    source: 'card.gss',
    line: 1,
    column: source.indexOf('color: red;')
  });
  expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
});

it('maps physical declarations in an atomic compatibility Module to authored declarations', () => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    compatibilityTargetStages: [{ safari: '6.0' }]
  });
  const source = '.card { flex-direction: column; color: red; }';
  expect(session.replaceStylesheet({ id: '/project/card.gss', source })).toMatchObject({
    committed: true,
    module: { compilationMode: 'atomic' }
  });
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  expect(
    originalPositionFor(map, generatedPosition(snapshot.css, '-webkit-box-orient: vertical;'))
  ).toMatchObject({
    source: 'card.gss',
    line: 1,
    column: source.indexOf('flex-direction:')
  });
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'color: red;'))).toMatchObject({
    source: 'card.gss',
    line: 1,
    column: source.indexOf('color:')
  });
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'vertical;'))).toMatchObject({
    source: 'card.gss',
    line: 1,
    column: source.indexOf('column;')
  });
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'red;'))).toMatchObject({
    source: 'card.gss',
    line: 1,
    column: source.indexOf('red;')
  });
});

it('maps both case-sensitive writes in one keyframe, including the name serialized by the host', () => {
  const id = '/project/frame.gss';
  for (const spelling of [String.raw`\--Tone`, String.raw`-\-Tone`, String.raw`\2d \2d Tone`]) {
    for (const stages of [undefined, [{ chrome: '120' }]]) {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        ...(stages && { compatibilityTargetStages: stages })
      });
      const source = `@keyframes fade{to{\n  --tone:.2;\n  ${spelling}:.4;\n}}`;
      expect(session.replaceStylesheet({ id, source })).toMatchObject({
        committed: true,
        diagnostics: []
      });
      const { css, sourceMap } = session.finalize(),
        map = new TraceMap(sourceMap);
      for (const [line, property] of [
        [2, '--tone'],
        [3, stages ? '--Tone' : spelling]
      ] as const) {
        expect(originalPositionFor(map, generatedPosition(css, `${property}:`))).toMatchObject({
          source: 'frame.gss',
          line,
          column: 2
        });
      }
      expect(sourceMap.sourcesContent).toEqual([source]);
    }
  }
});

it('does not assign a host-collapsed variable to one of two possible keyframe origins', () => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    compatibilityTargetStages: [{ chrome: '120' }]
  });
  const source = String.raw`@keyframes fade{to{
--Tone:.2;
\--Tone:.4;
}}`;
  expect(session.replaceStylesheet({ id: '/project/frame.gss', source }).committed).toBe(true);
  const { css, sourceMap } = session.finalize();
  expect(
    originalPositionFor(new TraceMap(sourceMap), generatedPosition(css, '--Tone: .4;')).source
  ).toBeNull();
});

it('traces an authored keyframe step and its declaration through resource output', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source = '@keyframes move { from { opacity: 0; } to { opacity: 1; } }';
  expect(session.replaceStylesheet({ id: '/project/move.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'from {'))).toMatchObject({
    source: 'move.gss',
    line: 1,
    column: source.indexOf('from {')
  });
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'opacity: 1;'))).toMatchObject({
    source: 'move.gss',
    line: 1,
    column: source.lastIndexOf('opacity:')
  });
  expect(originalPositionFor(map, generatedPosition(snapshot.css, '1;'))).toMatchObject({
    source: 'move.gss',
    line: 1,
    column: source.indexOf('1;')
  });
});

it('retains a keyframe step origin across target-generated prefixed resource pairs', () => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    compatibilityTargetStages: [{ safari: '6.0' }]
  });
  const source = '@keyframes move { to { opacity: 1; } } .card { animation-name: move; }';
  expect(session.replaceStylesheet({ id: '/project/move.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  expect(snapshot.css).toContain('@-webkit-keyframes');
  const map = new TraceMap(snapshot.sourceMap);
  for (let index = 0; index < 2; index++) {
    expect(originalPositionFor(map, generatedPosition(snapshot.css, 'to {', index))).toMatchObject({
      source: 'move.gss',
      line: 1,
      column: source.indexOf('to {')
    });
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, 'opacity: 1;', index))
    ).toMatchObject({
      source: 'move.gss',
      line: 1,
      column: source.indexOf('opacity:')
    });
  }
});

it('maps a shared property descriptor to the primary owner, not the first registered owner', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const b = '@property --tone { syntax: "<color>"; inherits: false; initial-value: red; }';
  const a = `\r\n${b}`;
  expect(session.replaceStylesheet({ id: '/project/b.gss', source: b }).committed).toBe(true);
  expect(session.replaceStylesheet({ id: '/project/a.gss', source: a }).committed).toBe(true);
  const snapshot = session.finalize();
  expect(snapshot.manifest.resources[0]?.sources).toEqual(['a.gss', 'b.gss']);
  expect(snapshot.manifest.resources[0]?.origins).toEqual([
    { moduleId: 'a.gss', range: { start: 2, end: a.length } },
    { moduleId: 'b.gss', range: { start: 0, end: b.length } }
  ]);
  expect(
    originalPositionFor(
      new TraceMap(snapshot.sourceMap),
      generatedPosition(snapshot.css, 'initial-value: red;')
    )
  ).toMatchObject({
    source: 'a.gss',
    line: 2,
    column: b.indexOf('initial-value:')
  });
  expect(snapshot.sourceMap.sourcesContent).toEqual([a]);
  expect(
    originalPositionFor(new TraceMap(snapshot.sourceMap), generatedPosition(snapshot.css, 'red;'))
  ).toMatchObject({
    source: 'a.gss',
    line: 2,
    column: b.indexOf('red;')
  });
});

it('maps global pass-through, atomic and resource blocks without borrowing unrelated Module origins', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const resource = '@font-face { font-family: Demo; src: url(demo.woff2); }';
  const mixed = 'body { margin: 0; } .icon { color: blue; }';
  expect(session.replaceStylesheet({ id: '/project/z.gss', source: resource }).committed).toBe(
    true
  );
  expect(session.replaceStylesheet({ id: '/project/p.gss', source: mixed }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  expect(originalPositionFor(map, generatedPosition(snapshot.css, '@font-face'))).toMatchObject({
    source: 'z.gss',
    line: 1,
    column: 0
  });
  expect(
    originalPositionFor(map, generatedPosition(snapshot.css, 'src: url(demo.woff2);'))
  ).toMatchObject({
    source: 'z.gss',
    line: 1,
    column: resource.indexOf('src:')
  });
  expect(
    originalPositionFor(map, generatedPosition(snapshot.css, 'url(demo.woff2);'))
  ).toMatchObject({
    source: 'z.gss',
    line: 1,
    column: resource.indexOf('url(demo.woff2);')
  });
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'color: blue;'))).toMatchObject({
    source: 'p.gss',
    line: 1,
    column: mixed.indexOf('color:')
  });
  expect(snapshot.sourceMap.sourcesContent).toEqual([resource, mixed]);
  expect(snapshot.manifest.preservedRules).toEqual([
    { moduleId: 'p.gss', range: { start: 0, end: mixed.indexOf(' .icon') } }
  ]);
});

it('maps expanded margin sides back to their authored declarations', () => {
  const source = '.box { margin: 1px 2px; margin-left: 9px; }';
  const session = createGssCompilerSession({ projectRoot: '/project' });
  expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, `margin-${side}:`))
    ).toMatchObject({
      source: 'box.gss',
      line: 1,
      column: source.indexOf(side === 'left' ? 'margin-left:' : 'margin:')
    });
  }
});

it('restores expanded margin output after an invalid replacement', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const id = '/project/box.gss';
  const source = '.box { margin: 1px 2px; margin-left: 9px; }';
  expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
  const initial = session.finalize();
  expect(session.replaceStylesheet({ id, source: '.box { broken }' }).committed).toBe(false);
  expect(session.finalize()).toEqual(initial);
  expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
  const recovered = session.finalize();
  expect(recovered.css).toBe(initial.css);
  expect(recovered.sourceMap).toEqual(initial.sourceMap);
  expect(recovered.manifest).toEqual(initial.manifest);
});

it('maps cross-scope expanded margin atoms to the originating shorthand', () => {
  const source = '.a { margin: 1px 2px; } .b { margin-left: 9px; }';
  const session = createGssCompilerSession({ projectRoot: '/project' });
  expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, `margin-${side}:`))
    ).toMatchObject({
      source: 'box.gss',
      line: 1,
      column: source.indexOf('margin:')
    });
  }
  expect(
    originalPositionFor(map, generatedPosition(snapshot.css, 'margin-left: 9px;'))
  ).toMatchObject({
    source: 'box.gss',
    line: 1,
    column: source.indexOf('margin-left:')
  });
});

it('maps cross-scope expanded padding atoms to their authored declarations', () => {
  const source = '.a { padding: 1px 2px; } .b { padding-left: 9px; }';
  const session = createGssCompilerSession({ projectRoot: '/project' });
  expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, `padding-${side}:`))
    ).toMatchObject({
      source: 'box.gss',
      line: 1,
      column: source.indexOf('padding:')
    });
  }
  expect(
    originalPositionFor(map, generatedPosition(snapshot.css, 'padding-left: 9px;'))
  ).toMatchObject({
    source: 'box.gss',
    line: 1,
    column: source.indexOf('padding-left:')
  });
});

it('maps the retained declaration after an invalid padding shorthand is ignored', () => {
  const source = '.box { padding-left: 9px; padding: -1px; }';
  const session = createGssCompilerSession({ projectRoot: '/project' });
  expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  expect(
    originalPositionFor(
      new TraceMap(snapshot.sourceMap),
      generatedPosition(snapshot.css, 'padding-left:')
    )
  ).toMatchObject({
    source: 'box.gss',
    line: 1,
    column: source.indexOf('padding-left:')
  });
});

it('maps cross-scope expanded inset atoms to their original declarations', () => {
  const source = '.a { inset: 1px 2px; } .b { left: 9px; }';
  const session = createGssCompilerSession({ projectRoot: '/project' });
  expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    expect(originalPositionFor(map, generatedPosition(snapshot.css, `${side}:`))).toMatchObject({
      source: 'box.gss',
      line: 1,
      column: source.indexOf('inset:')
    });
  }
  expect(originalPositionFor(map, generatedPosition(snapshot.css, 'left: 9px;'))).toMatchObject({
    source: 'box.gss',
    line: 1,
    column: source.indexOf('left:')
  });
});

it.each(['scroll-margin', 'scroll-padding'])(
  'maps expanded %s sides and the competing longhand to their own sources',
  (family) => {
    const source = `.a{${family}:1px 2px}.b{${family}-left:9px}`;
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id: '/project/scroll.gss', source }).committed).toBe(true);
    const snapshot = session.finalize();
    const map = new TraceMap(snapshot.sourceMap);
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(
        originalPositionFor(map, generatedPosition(snapshot.css, `${family}-${side}:`))
      ).toMatchObject({
        source: 'scroll.gss',
        line: 1,
        column: source.indexOf(`${family}:`)
      });
    }
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, `${family}-left: 9px;`))
    ).toMatchObject({
      source: 'scroll.gss',
      line: 1,
      column: source.indexOf(`${family}-left:`)
    });
  }
);

it.each(['margin', 'padding', 'inset', 'scroll-margin', 'scroll-padding'])(
  'maps expanded logical %s declarations to authored sources',
  (family) => {
    for (const axis of ['inline', 'block']) {
      const property = `${family}-${axis}`;
      const source = `.a{${property}:1px 2px}.b{${property}-start:9px}`;
      const session = createGssCompilerSession({ projectRoot: '/project' });
      expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
      const snapshot = session.finalize();
      const map = new TraceMap(snapshot.sourceMap);
      for (const side of ['start', 'end']) {
        expect(
          originalPositionFor(map, generatedPosition(snapshot.css, `${property}-${side}:`))
        ).toMatchObject({ source: 'box.gss', line: 1, column: source.indexOf(`${property}:`) });
      }
      expect(
        originalPositionFor(map, generatedPosition(snapshot.css, `${property}-start: 9px;`))
      ).toMatchObject({ source: 'box.gss', line: 1, column: source.indexOf(`${property}-start:`) });
    }
  }
);

it.each(['margin', 'padding', 'inset', 'scroll-padding'])(
  'maps percentage %s shorthand and longhand to their own sources',
  (family) => {
    for (const axis of ['', '-inline', '-block']) {
      const shorthand = `${family}${axis}`;
      const side = axis ? `${shorthand}-start` : family === 'inset' ? 'left' : `${family}-left`;
      const source = `.a{${shorthand}:1% 2px}.b{${side}:9%}`;
      const session = createGssCompilerSession({ projectRoot: '/project' });
      expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
      const snapshot = session.finalize();
      const map = new TraceMap(snapshot.sourceMap);
      expect(
        originalPositionFor(map, generatedPosition(snapshot.css, `${side}:`, 0))
      ).toMatchObject({ source: 'box.gss', line: 1, column: source.indexOf(`${shorthand}:`) });
      expect(
        originalPositionFor(map, generatedPosition(snapshot.css, `${side}:`, 1))
      ).toMatchObject({ source: 'box.gss', line: 1, column: source.indexOf(`${side}:`) });
    }
  }
);

it.each(['margin', 'padding', 'inset', 'scroll-margin', 'scroll-padding'])(
  'maps expanded %s font lengths to authored declarations',
  (family) => {
    const source = `.a{${family}-inline:1em 2rem}.b{${family}-inline-start:3em}`;
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id: '/project/box.gss', source }).committed).toBe(true);
    const snapshot = session.finalize();
    const map = new TraceMap(snapshot.sourceMap);
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, `${family}-inline-start:`, 0))
    ).toMatchObject({ source: 'box.gss', line: 1, column: source.indexOf(`${family}-inline:`) });
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, `${family}-inline-start:`, 1))
    ).toMatchObject({
      source: 'box.gss',
      line: 1,
      column: source.indexOf(`${family}-inline-start:`)
    });
  }
);

it('maps expanded border widths to their authored shorthand and surviving side declaration', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source = '.a,.b {\n  border-width: 1px 2px;\n  border-left-width: 9px;\n}';
  expect(session.replaceStylesheet({ id: '/project/border.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  const map = new TraceMap(snapshot.sourceMap);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    expect(
      originalPositionFor(map, generatedPosition(snapshot.css, `border-${side}-width:`))
    ).toMatchObject({ source: 'border.gss', line: side === 'left' ? 3 : 2, column: 2 });
  }
  expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
});

it('maps reused physical writes to a deterministic original while retaining both origins', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const source = '.a{\n  margin-left:1px;\n}\n.b{margin-left:1px}';
  expect(session.replaceStylesheet({ id: '/project/reuse.gss', source }).committed).toBe(true);
  const snapshot = session.finalize();
  expect(snapshot.manifest.rules).toHaveLength(1);
  expect(snapshot.manifest.rules[0]!.origins.map(({ range }) => range.start)).toEqual([
    source.indexOf('margin-left'),
    source.lastIndexOf('margin-left')
  ]);
  expect(
    originalPositionFor(
      new TraceMap(snapshot.sourceMap),
      generatedPosition(snapshot.css, 'margin-left:')
    )
  ).toMatchObject({ source: 'reuse.gss', line: 2, column: 2 });
  expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
});

it('retains authored origins and map locations when conditional atoms share', () => {
  const session = createGssCompilerSession({
    projectRoot: '/project',
    conditions: { media: ['(min-width:1px)'] }
  });
  const source = '@media (min-width:1px){\n.a{margin-left:1px}\n.b{margin-left:1px}\n}';
  expect(session.replaceStylesheet({ id: '/project/conditional.gss', source }).committed).toBe(
    true
  );
  const snapshot = session.finalize();
  expect(snapshot.manifest.rules).toHaveLength(1);
  expect(snapshot.manifest.rules[0]!.origins).toHaveLength(2);
  expect(
    originalPositionFor(
      new TraceMap(snapshot.sourceMap),
      generatedPosition(snapshot.css, 'margin-left:')
    )
  ).toMatchObject({ source: 'conditional.gss', line: 2, column: 3 });
  expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
});

it('keeps the source of each reopened query, frame and registration after media ordering', () => {
  const source = [
    '@media (min-width:640px){.a{color:red}}',
    '@media (min-width:1024px){.b{color:blue}',
    '@keyframes fade{to{opacity:.7}}',
    '@property --tone{syntax:"<number>";inherits:false;initial-value:.7}}',
    '@media (min-width:640px){.c{color:red}}',
    '@keyframes fade{to{opacity:.2}}',
    '@property --tone{syntax:"<number>";inherits:false;initial-value:.2}'
  ].join('\n');
  const session = createGssCompilerSession({ projectRoot: '/project' });
  expect(session.replaceStylesheet({ id: '/project/Media.gss', source }).committed).toBe(true);
  const { css, sourceMap } = session.finalize();
  const map = new TraceMap(sourceMap);
  for (const [token, occurrence, line] of [
    ['color: red', 0, 1],
    ['color: blue', 0, 2],
    ['color: red', 1, 5],
    ['opacity: .7', 0, 3],
    ['opacity: .2', 0, 6],
    ['initial-value: .2', 0, 7]
  ] as const) {
    expect(originalPositionFor(map, generatedPosition(css, token, occurrence))).toMatchObject({
      source: 'Media.gss',
      line
    });
  }
});

it('shares nested query prefixes across modules and slots without losing declaration sources', () => {
  const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
  const a = {
    id: '/project/A.gss',
    source:
      '@layer ui { @media all { @supports (display:grid) {\n.a{color:red}\n.b{color:blue}\n} } }'
  };
  const b = {
    id: '/project/B.gss',
    source:
      '@layer ui { @media all {\n@container (width > 1px){.b{opacity:.4}}\n@supports (display:grid){.b{display:block;display:grid}} } }'
  };
  const add = (sheet: typeof a) => expect(session.replaceStylesheet(sheet).diagnostics).toEqual([]);
  add(b);
  add(a);
  const { css, sourceMap, manifest } = session.finalize();
  const chain: string[] = [];
  postcss.parse(css).walkAtRules((rule) => {
    const parent = rule.parent;
    chain.push(`${parent?.type === 'atrule' ? parent.name : 'root'}/${rule.name}`);
  });
  expect(chain).toEqual(['root/layer', 'layer/media', 'media/container', 'media/supports']);
  expect(manifest.rules.map((r) => r.value)).toEqual(['.4', 'red', 'grid', 'blue']);
  const map = new TraceMap(sourceMap);
  for (const [file, line, token] of [
    [a, 2, 'color: red'],
    [a, 3, 'color: blue'],
    [b, 2, 'opacity:'],
    [b, 3, 'display: block'],
    [b, 3, 'display: grid']
  ] as const) {
    expect(originalPositionFor(map, generatedPosition(css, token))).toMatchObject({
      source: file.id.slice('/project/'.length),
      line,
      column: file.source.split('\n')[line - 1]!.lastIndexOf(token.replace(': ', ':'))
    });
  }
  session.invalidate(a.id);
  expect(session.finalize().css).not.toContain('color:');
  add(a);
  expect(session.finalize()).toMatchObject({ css, sourceMap, manifest });
});

it('shares queries across preserved and atomic selectors while mapping each asset and declaration', () => {
  const session = createGssCompilerSession({ projectRoot: '/p' });
  const source =
    '@media all {\nbody{background-image:url(tile.svg)}\n:where(.card) > p{opacity:.7}\n.card{color:red}\n}';
  const result = session.replaceStylesheet({
    id: '/p/Card.gss',
    source,
    assetReferences: [{ kind: 'asset', url: 'tile.svg', identity: 'tile' }]
  });
  expect(result.diagnostics).toEqual([]);
  const { css, sourceMap, manifest } = session.finalize({ resolveAssetUrl: () => '/image.svg' });
  expect(css.match(/@media all/g)).toHaveLength(1);
  expect(css).toContain('url("/image.svg")');
  expect(manifest.preservedRules).toHaveLength(2);
  const map = new TraceMap(sourceMap);
  for (const [i, token] of ['background-image:', 'opacity:', 'color:'].entries()) {
    expect(originalPositionFor(map, generatedPosition(css, token))).toMatchObject({
      source: 'Card.gss',
      line: i + 2
    });
  }
});
