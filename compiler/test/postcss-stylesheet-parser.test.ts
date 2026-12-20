import { describe, expect, it } from 'vitest';
import { parseStylesheet } from '../src/infrastructure/postcss-stylesheet-parser.js';
import type { ParsedStylesheet } from '../src/application/css-parser-port.js';
import { getOwnershipPath } from '../src/domain/ownership-path.js';

const id = '/project/card.gss';
const source =
  '.card {\r\n color: /*😀*/ red;\r\n & .icon, & .badge { width: 1px; }\r\n height: 2px;\r\n}';

function withoutSourceIds(parsed: ParsedStylesheet): string {
  return JSON.stringify(parsed, (key, value: unknown) => (key === 'sourceId' ? undefined : value));
}

describe('CSS whitespace boundaries', () => {
  it('uses the whole escaped at-keyword and leaves declaration text and source spans intact', () => {
    const source = String.raw`@\6c ayer 组件 {
      @m\65 dia all {
        .card { content: "@m\65 dia"; color: red }
      }
    }`;
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.declaredLayers).toEqual(['组件']);
    expect(parsed.rules).toHaveLength(1);
    const rule = parsed.rules[0]!;
    expect(rule.conditions).toEqual([{ kind: 'media', query: 'all' }]);
    expect(rule.declarations[0]!.value).toBe(String.raw`"@m\65 dia"`);
    const color = rule.declarations[1]!.source;
    expect(source.slice(color.start, color.end)).toBe('color: red');
  });

  const descriptors = 'syntax:"<number>";inherits:false;initial-value:.4';
  it.each(['--\ufeff色', '--É', '--e\u0301'])(
    'keeps the literal registration %j distinct from --tone',
    (name) => {
      const parsed = parseStylesheet(
        id,
        `@property --tone{${descriptors}}@property ${name}\t{${descriptors}}`
      );
      expect(parsed.diagnostics).toEqual([]);
      expect(parsed.resources).toMatchObject([{ name: '--tone' }, { name }]);
    }
  );
  it.each(['--', '--two words', '"--色"', '\u00a0--tone'])(
    'passes non-custom-property @property prelude %j through as global rule without GSS1101 blocking',
    (name) => {
      const parsed = parseStylesheet(id, `@property ${name}{${descriptors}}`);
      expect(parsed.diagnostics).toEqual([]);
      expect(parsed.resources).toEqual([]);
      expect(parsed.rawAtRules).toHaveLength(1);
    }
  );
  it(' preserves @media query text with non-ASCII whitespace intact', () => {
    for (const suffix of ['\u00a0', '\ufeff']) {
      const query = `screen${suffix}`;
      expect(parseStylesheet(id, `@media ${query}{.a{color:red}}`).rules[0]?.conditions).toEqual([
        { kind: 'media', query }
      ]);
    }
  });
});

describe('PostCSS adapter original-source provenance', () => {
  it('records explicit global syntax per selector-list branch, including nested pseudos', () => {
    const parsed = parseStylesheet(
      id,
      '.a:is([data-s=":global("]), .b:where(:not(:global(.tag))) { color:red }'
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.rules.map((r) => [!!r.hasExplicitGlobal, r.nodes[0]!.states])).toEqual([
      [false, ['is([data-s=":global("])']],
      [true, ['where(:not(:global(.tag)))']]
    ]);
  });

  it.each([
    String.raw`!\69mportant`,
    String.raw`!/**/\000049 mPoRtaNt/**/`,
    String.raw`! impor\tant`,
    '!IMPORTANT'
  ])('separates trailing priority %s from the value, not from the authored range', (suffix) => {
    const declaration = `--Fade:.4 ${suffix};`;
    const source = `.card { ${declaration} }`;
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    const decl = parsed.rules[0]!.declarations[0]!;
    expect(decl).toMatchObject({ property: '--Fade', value: '.4', important: true });
    expect(source.slice(decl.source.start, decl.source.end)).toBe(declaration);
  });

  it.each([
    String.raw`"!\69mportant"`,
    String.raw`var(--x, !\69mportant)`,
    String.raw`[!\69mportant]`,
    String.raw`\!important`,
    String.raw`!\69m/**/portant`,
    String.raw`!\69mportant extra`,
    String.raw`.4 !\69 important`,
    String.raw`!\69mportant\ `,
    '!\u00a0important'
  ])('keeps %s as value tokens, not declaration priority', (value) => {
    const parsed = parseStylesheet(id, `.card { --x:${value}; }`);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.rules[0]!.declarations[0]).toMatchObject({ value, important: false });
  });

  it.each([
    [String.raw`slot\ ;`, String.raw`slot\ `],
    [String.raw`slot\ `, String.raw`slot\ `],
    [String.raw`slot\   `, String.raw`slot\ `],
    ['slot\\\t;', 'slot\\\t'],
    [String.raw`slot\\\  ;`, String.raw`slot\\\ `],
    [String.raw`slot\\  ;`, String.raw`slot\\`],
    ['slot   ', 'slot']
  ])('keeps escaped trailing whitespace, not formatting, in %j', (input, value) => {
    for (const property of ['grid-column-start', '--line']) {
      const source = `\uFEFF.card{& .item{${property}:${input}}}`;
      const parsed = parseStylesheet(id, source);
      expect(parsed.diagnostics).toEqual([]);
      const decl = parsed.rules[0]!.declarations[0]!;
      expect(decl).toMatchObject({ property, value, important: false });
      expect(source.slice(decl.source.start, decl.source.end)).toContain(`${property}:${value}`);
    }
  });

  it.each(['', ';', ' !important', String.raw` !\69mportant`])(
    'keeps a custom property comment that protects a terminal escaped blank before %j',
    (tail) => {
      const value = String.raw`slot\ /**/`;
      const parsed = parseStylesheet(id, `.card{--line:${value}${tail}}`);
      expect(parsed.rules[0]!.declarations[0]).toMatchObject({
        value,
        important: tail.includes('!')
      });
    }
  );

  it('leaves the normalized value of a commented shorthand independent of its priority spelling', () => {
    const read = (suffix: string) =>
      parseStylesheet(id, `.card{margin:1px /* label */ 2px ${suffix};}`).rules[0]!
        .declarations[0]!;
    const plain = read('!important');
    expect(read(String.raw`!\69mportant`)).toMatchObject({ value: plain.value, important: true });
  });

  it.each(['\uFEFF', '\u00a0', String.raw`Demo\ `])(
    'keeps %j in the value before an escaped priority',
    (value) => {
      const parsed = parseStylesheet(id, `.card{--name:${value} !\\69mportant}`);
      expect(parsed.rules[0]!.declarations[0]).toMatchObject({ value, important: true });
    }
  );

  it('accepts CSS percentage tokens in keyframe lists and keeps the original frame range', () => {
    const frame = 'from, -0%, .5%, +25%, 5e1%, 1E+2% { opacity: .25 }';
    const source = `@keyframes pulse { ${frame} }`;
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    const resource = parsed.resources[0];
    if (resource?.kind !== 'keyframes') {
      throw new Error('Expected keyframes');
    }
    expect(resource.frames).toMatchObject([{ selector: 'from, -0%, .5%, +25%, 5e1%, 1e+2%' }]);
    const { start, end } = resource.frames[0]!.source;
    expect(source.slice(start, end)).toBe(frame);
  });

  it('passes custom or scroll-driven keyframe selectors (like entry 50%) through without GSS1101 blocking', () => {
    const parsed = parseStylesheet(id, '@keyframes pulse { entry 50% { opacity: 0 } }');
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.rawAtRules).toHaveLength(1);
  });

  it('normalizes registered at-keywords and frame keywords while preserving names and spans', () => {
    const source = `@LaYeR Theme { .a { @MeDiA print { @SuPpOrTs (display: grid) { @CoNtAiNeR Card (width > 0px) { color: red } } } } }
@KeYfRaMeS Spin { FrOm, 50% { opacity: 0 } To { opacity: 1 } }
@PrOpErTy --Brand { syntax: "<color>"; inherits: false; initial-value: red }
@FoNt-FaCe { font-family: Demo; src: url(a.woff2) }`;
    const canonical = source.replace(/@[a-z-]+|FrOm|\bTo\b/gi, (word) => word.toLowerCase());
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed).toEqual(parseStylesheet(id, canonical));
    expect(parsed.rules[0]).toMatchObject({
      layer: 'Theme',
      conditions: [
        { kind: 'media', query: 'print' },
        { kind: 'supports', query: '(display: grid)' },
        { kind: 'container', query: 'Card (width > 0px)' }
      ]
    });
    expect(parsed.resources).toMatchObject([
      { name: 'Spin', frames: [{ selector: 'from, 50%' }, { selector: 'to' }] },
      { name: '--Brand' },
      { kind: 'font-face' }
    ]);
    const span = parsed.resources[0]!.source;
    expect(source.slice(span.start, span.end)).toContain('@KeYfRaMeS Spin { FrOm');
    expect(
      parseStylesheet(id, '@Keyframes Spin { from { opacity: 0 } }').diagnostics
    ).toMatchObject([{ code: 'GSS1002', range: { start: 0, end: 10 } }]);
  });

  it('keeps nested attribute operators, quoted pipes and escaped class names in source order', () => {
    const source = String.raw`.card {
      color: blue;
      &[lang|=en] {
        color: red;
        &[data-key="a|b"] { opacity: .5 }
        padding: 1px;
      }
      & > .a\|b { margin: var(--space, 2px) }
      color: green;
    }`;
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    expect(
      parsed.rules.map(({ selector, declarations }) => [
        selector,
        ...declarations.map(({ source: span }) => source.slice(span.start, span.end))
      ])
    ).toEqual([
      ['.card', 'color: blue;'],
      ['.card[lang|=en]', 'color: red;'],
      ['.card[lang|=en][data-key="a|b"]', 'opacity: .5'],
      ['.card[lang|=en]', 'padding: 1px;'],
      [String.raw`.card > .a\|b`, 'margin: var(--space, 2px)'],
      ['.card', 'color: green;']
    ]);
  });

  it('retains UTF-16 half-open spans through nesting splits, list expansion, CRLF and Unicode comments', () => {
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    expect(
      parsed.rules.map(({ selector, source, sourceOrdinal, declarations }) => ({
        selector,
        source,
        sourceOrdinal,
        declarations
      }))
    ).toEqual([
      {
        selector: '.card',
        source: { sourceId: id, start: 0, end: 82 },
        sourceOrdinal: 0,
        declarations: [
          {
            property: 'color',
            value: 'red',
            important: false,
            source: { sourceId: id, start: 10, end: 28 }
          }
        ]
      },
      {
        selector: '.card .icon',
        source: { sourceId: id, start: 31, end: 64 },
        sourceOrdinal: 1,
        declarations: [
          {
            property: 'width',
            value: '1px',
            important: false,
            source: { sourceId: id, start: 51, end: 62 }
          }
        ]
      },
      {
        selector: '.card .badge',
        source: { sourceId: id, start: 31, end: 64 },
        sourceOrdinal: 1,
        declarations: [
          {
            property: 'width',
            value: '1px',
            important: false,
            source: { sourceId: id, start: 51, end: 62 }
          }
        ]
      },
      {
        selector: '.card',
        source: { sourceId: id, start: 0, end: 82 },
        sourceOrdinal: 2,
        declarations: [
          {
            property: 'height',
            value: '2px',
            important: false,
            source: { sourceId: id, start: 67, end: 79 }
          }
        ]
      }
    ]);
    const nested = parsed.rules[1]!;
    expect(source.slice(nested.source.start, nested.source.end)).toBe(
      '& .icon, & .badge { width: 1px; }'
    );
    expect(source.slice(10, 28)).toBe('color: /*😀*/ red;');
    expect(JSON.stringify(parseStylesheet(id, source))).toBe(JSON.stringify(parsed));
    expect(withoutSourceIds(parseStylesheet('/relocated/card.gss', source))).toBe(
      withoutSourceIds(parsed)
    );
  });

  it('attributes every plain list branch to its enclosing authored rule, not the selector substring', () => {
    const source = '.a,\r\n.b { color:red }';
    const parsed = parseStylesheet('relative.gss', source);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.rules.map(({ source }) => source)).toEqual([
      { sourceId: 'relative.gss', start: 0, end: 21 },
      { sourceId: 'relative.gss', start: 0, end: 21 }
    ]);
    expect(parsed.rules[0]!.declarations[0]!.source).toEqual({
      sourceId: 'relative.gss',
      start: 10,
      end: 19
    });
  });

  it('retains exact resource, frame and declaration node spans including final declarations without semicolons', () => {
    const source =
      '@keyframes pulse { from, 50% { width: 1px; } to { width: 2px; } }\r\n' +
      '@property --size { syntax: "<length>"; inherits: false; initial-value: 1px }\r\n' +
      '@font-face { font-family: "😀"; src: url(font.woff2) }';
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    expect(
      parsed.resources.map((resource) => source.slice(resource.source.start, resource.source.end))
    ).toEqual([
      '@keyframes pulse { from, 50% { width: 1px; } to { width: 2px; } }',
      '@property --size { syntax: "<length>"; inherits: false; initial-value: 1px }',
      '@font-face { font-family: "😀"; src: url(font.woff2) }'
    ]);
    const frames = parsed.resources[0]!;
    if (frames.kind !== 'keyframes') {
      throw new Error('Expected keyframes');
    }
    expect(frames.frames.map(({ source: span }) => source.slice(span.start, span.end))).toEqual([
      'from, 50% { width: 1px; }',
      'to { width: 2px; }'
    ]);
    const declarations = parsed.resources.flatMap((r) =>
      r.kind === 'keyframes' ? r.frames.flatMap(({ declarations }) => declarations) : r.declarations
    );
    expect(declarations.map(({ source: span }) => source.slice(span.start, span.end))).toEqual([
      'width: 1px;',
      'width: 2px;',
      'syntax: "<length>";',
      'inherits: false;',
      'initial-value: 1px',
      'font-family: "😀";',
      'src: url(font.woff2)'
    ]);
    expect(declarations.every(({ source }) => source.sourceId === id)).toBe(true);
  });

  it('returns no normalized partial result for malformed nested list branches', () => {
    expect(
      parseStylesheet(id, '.good { color: red; } .outer { & .ok, & .bad) { width: 1px; } }')
    ).toMatchObject({
      rules: [],
      resources: [],
      diagnostics: [
        {
          code: 'GSS1001',
          phase: 'parse',
          severity: 'error',
          id,
          message: 'Invalid CSS syntax.',
          range: { start: 31, end: 61 }
        }
      ]
    });
  });
});

it.each(['\uFEFF', '\uFFFE'])(
  'keeps offsets in unchanged caller input after a leading %j marker',
  (marker) => {
    const source = marker + '.a { color:red }';
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.rules[0]!.source).toEqual({ sourceId: id, start: 1, end: 17 });
    expect(parsed.rules[0]!.declarations[0]!.source).toEqual({ sourceId: id, start: 6, end: 15 });
    const { start, end } = parsed.rules[0]!.source;
    expect(source.slice(start, end)).toBe('.a { color:red }');
  }
);

it.each(['\uFEFF', '\uFFFE'])(
  'preserves %j-prefixed descendant/list clones and resource node spans',
  (marker) => {
    const source =
      marker +
      '.a { & .b, & .c { color: /*😀*/ red; } }\r\n' +
      '@keyframes pulse { from { width:1px } }\r\n' +
      '@property --size { syntax:"<length>"; inherits:false; initial-value:1px }\r\n' +
      '@font-face { font-family:Demo; src:url(font.woff2) }';
    const parsed = parseStylesheet(id, source);
    expect(parsed.diagnostics).toEqual([]);
    expect(
      parsed.rules.map(({ selector, source: span }) => [
        selector,
        source.slice(span.start, span.end)
      ])
    ).toEqual([
      ['.a .b', '& .b, & .c { color: /*😀*/ red; }'],
      ['.a .c', '& .b, & .c { color: /*😀*/ red; }']
    ]);
    expect(
      parsed.rules.map(({ declarations }) => {
        const span = declarations[0]!.source;
        return source.slice(span.start, span.end);
      })
    ).toEqual(['color: /*😀*/ red;', 'color: /*😀*/ red;']);
    expect(parsed.resources.map(({ source: span }) => source.slice(span.start, span.end))).toEqual([
      '@keyframes pulse { from { width:1px } }',
      '@property --size { syntax:"<length>"; inherits:false; initial-value:1px }',
      '@font-face { font-family:Demo; src:url(font.woff2) }'
    ]);
    const resource = parsed.resources[0]!;
    if (resource.kind !== 'keyframes') {
      throw new Error('Expected keyframes');
    }
    const frame = resource.frames[0]!;
    expect(source.slice(frame.source.start, frame.source.end)).toBe('from { width:1px }');
    const declaration = frame.declarations[0]!;
    expect(source.slice(declaration.source.start, declaration.source.end)).toBe('width:1px');
  }
);

it('preserves each selector segment and the established external early-return state handling', () => {
  const parsed = parseStylesheet(
    id,
    '.a:hover:hover .b:focus{color:red}.a:hover:hover :global(.external){color:blue}'
  );
  expect(parsed.diagnostics).toEqual([]);
  expect(
    parsed.rules.map(({ nodes, relations, externalTarget }) => ({
      nodes: nodes.map(({ name, states }) => ({ name, states })),
      relations,
      externalTarget
    }))
  ).toEqual([
    {
      nodes: [
        { name: 'a', states: ['hover', 'hover'] },
        { name: 'b', states: ['focus'] }
      ],
      relations: ['descendant'],
      externalTarget: undefined
    },
    {
      nodes: [{ name: 'a', states: ['hover', 'hover'] }],
      relations: [],
      externalTarget: { relation: 'descendant', selector: '.external' }
    }
  ]);
});

it('binds selector conditions to nodes while preserving shared declarations and deriving ownership names', () => {
  const parsed = parseStylesheet(
    id,
    '.a:hover .b[role="x"], .c:has(.flag,.other):has(.flag) { color:red }'
  );
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.rules[0]!.nodes).toMatchObject([
    { name: 'a', states: ['hover'], attributes: [], hasConditions: [], pseudoElement: null },
    {
      name: 'b',
      states: [],
      attributes: [{ attribute: 'role', operator: '=', value: 'x' }],
      hasConditions: [],
      pseudoElement: null
    }
  ]);
  expect(parsed.rules[1]!.nodes).toMatchObject([
    {
      name: 'c',
      states: [],
      attributes: [],
      hasConditions: [
        { alternatives: [{ observedClass: 'flag' }, { observedClass: 'other' }] },
        { alternatives: [{ observedClass: 'flag' }] }
      ],
      pseudoElement: null
    }
  ]);
  expect(parsed.rules[0]!.declarations).toBe(parsed.rules[1]!.declarations);
  expect(getOwnershipPath(parsed.rules[0]!.nodes)).toEqual(['a', 'b']);
  expect(parsed.rules[0]!.relations).toEqual(['descendant']);
  const renamed = parsed.rules[0]!.nodes.map((node) => ({ ...node, name: `new-${node.name}` }));
  expect(getOwnershipPath(renamed)).toEqual(['new-a', 'new-b']);
  expect(getOwnershipPath(parsed.rules[0]!.nodes)).toEqual(['a', 'b']);
});
