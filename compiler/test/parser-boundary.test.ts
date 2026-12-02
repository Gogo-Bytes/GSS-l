import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createIdentityViewSession as createGssCompilerSession } from './identity-view-session.js';
import { snapshotSemanticView } from './snapshot-semantic-view.js';

describe('parser failures through the public session', () => {
  it.each(['.good, .bad)', '.good, .bad[=x]', '.good, .bad:'])(
    'rejects malformed selector branch %s without losing the last contribution', (selector) => {
      const compiler = createGssCompilerSession({ projectRoot: '/private/project' });
      const id = '/private/project/card.gss';
      compiler.replaceStylesheet({ id, source: '.card { color: red; }' });
      const previous = compiler.finalize();
      const schema = compiler.getScopeSchema(id);
      const result = compiler.replaceStylesheet({ id, source: `${selector} { color: blue; }` });
      expect(result).toMatchObject({ id, committed: false, generation: 1, diagnostics: [{
        code: 'GSS1001', phase: 'parse', severity: 'error', id
      }] });
      expect(result.diagnostics[0]!.message).not.toContain('/private');
      expect(result.module).toBeUndefined();
      expect(compiler.finalize()).toEqual(previous);
      expect(compiler.getScopeSchema(id)).toEqual(schema);
    }
  );
});

const bracketUrl = String.raw`u\72l(./a[.svg)`;

it.each([
  [`.card{${bracketUrl}:red}`, 'GSS1001'], [`.card{bad!:${bracketUrl}}`, 'GSS1001'],
  [`.card:is(${bracketUrl}){color:red}`, 'GSS1001'],
  [`@media ${bracketUrl}{.card{opacity:.4}}`, 'GSS1101'],
  [`@supports (background-image:${bracketUrl}){.card{opacity:.4}}`, 'GSS1101'],
  [`background-image:${bracketUrl};`, 'GSS1001'],
  [String.raw`.card{background:u\72l(./bad path[.svg)}`, 'GSS1001'],
  [`.card{background:foo\u00a0${bracketUrl}}`, 'GSS1001']
] as const)('preserves rejection outside a complete URL token in a declaration value: %s', (other, code) => {
  const id = '/p/Card.gss', session = createGssCompilerSession({ projectRoot: '/p' });
  const good = `.card{background-image:${bracketUrl}}`;
  expect(session.replaceStylesheet({ id, source: good }).committed).toBe(true);
  const before = session.finalize();
  for (const source of [other, good + other, other + good]) {
    expect(session.replaceStylesheet({ id, source })).toMatchObject({ committed: false, generation: 1, diagnostics: [{ code }] });
    expect(session.finalize()).toEqual(before);
  }
});

it.each([
  ['/*unclosed', '/*', 0], ['.b{content:"unclosed', '"', 0], ['.b{x:var(--x}', '(', 1], ['}', '}', 1]
] as const)('locates %s after two opaque URLs without replacing the previous snapshot', (suffix, point, size) => {
  const id = '/p/Card.gss', session = createGssCompilerSession({ projectRoot: '/p' });
  const good = `\uFEFF/*😀*/\r\n.card{background-image:${bracketUrl},${bracketUrl} !important}`;
  expect(session.replaceStylesheet({ id, source: good }).committed).toBe(true);
  const before = session.finalize(), source = good + '\r\n' + suffix, start = source.lastIndexOf(point);
  expect(session.replaceStylesheet({ id, source })).toMatchObject({ committed: false, generation: 1,
    diagnostics: [{ code: 'GSS1001', range: { start, end: start + size } }] });
  expect(session.finalize()).toEqual(before);
});

describe('parser seam output compatibility', () => {
  it.each([
    '.good, div { color: blue; }',
    '.good { color: blue; } .outer { & .good, & .bad) { width: 1px; } }',
    '.good { color: blue; /* unclosed',
    '/* 😀 */ .good { color: blue; } @unsupported {}',
    '/*! keep this notice */ .good { color: blue; }',
    '.good { color: blue;'
  ])('does not commit a partial contribution for %s', (source) => {
    const id = '/private/project/card.gss';
    const compiler = createGssCompilerSession({ projectRoot: '/private/project' });
    compiler.replaceStylesheet({ id, source: '.card { color: red; }' });
    const previous = compiler.finalize();
    const failed = compiler.replaceStylesheet({ id, source });
    expect(failed).toMatchObject({ committed: false, generation: 1 });
    expect(failed.diagnostics.some(({ severity }) => severity === 'error')).toBe(true);
    expect(failed.diagnostics.every(({ message }) => !message.includes('/private'))).toBe(true);
    expect(compiler.finalize()).toEqual(previous);
  });

  it('ignores standalone notes without changing scopes, nesting, fallbacks or original locations', () => {
    const id = '/project/card.gss';
    const source = '/* 😀 */\r\n.card { display:block; /* fallback */ display:flex; /* nested */ & .icon { content:"/* literal */" } }\n' +
      '/* between */ @media print { /* inside */ .card { color:blue } }';
    const compiler = createGssCompilerSession({ projectRoot: '/project', conditions: { media: ['print'] } });
    const plain = source.replace(/\/\* (?:😀|fallback|nested|between|inside) \*\//gu, '');
    const baseline = compiler.replaceStylesheet({ id, source: plain });
    expect(baseline.diagnostics).toEqual([]);
    const css = compiler.finalize().css;
    expect(css).toContain('display: block;\n  display: flex;');
    expect(css).toContain('content: "/* literal */";');
    expect(css).toContain('@media print');
    const result = compiler.replaceStylesheet({ id, source });
    expect(result.diagnostics).toEqual([]);
    expect(result.module?.scopeSchema).toEqual(baseline.module?.scopeSchema);
    const snapshot = compiler.finalize();
    expect(snapshot.css).toBe(css);
    expect(snapshot.sourceMap.sourcesContent).toEqual([source]);
    const color = snapshot.manifest.rules.find(rule => rule.property === 'color')!.origins[0]!.range;
    expect(source.slice(color.start, color.end)).toBe('color:blue');
  });

  it('keeps keyframes identity independent of frame/declaration source locations', () => {
    const keyframes = '@keyframes pulse { from { width: 1px; } to { width: 2px; } }';
    const shifted = '@keyframes pulse { /* frames */\r\n from { /* start */ width: /*😀*/ 1px; }\r\n to { width: 2px; }\r\n }';
    const compile = (root: string, source: string) => {
      const compiler = createGssCompilerSession({ projectRoot: root });
      const result = compiler.replaceStylesheet({ id: `${root}/card.gss`, source });
      expect(result.committed).toBe(true);
      expect(result.diagnostics).toEqual([]);
      return compiler.finalize();
    };
    const baseline = compile('/one', keyframes);
    expect(baseline.report.resources).toBe(1);
    expect(baseline.manifest.resources).toHaveLength(1);
    const relocated = compile('/two', `\r\n${shifted}`);
    expect(snapshotSemanticView(relocated)).toEqual(snapshotSemanticView(baseline));
    expect(relocated.sourceMap.sourcesContent).toEqual([`\r\n${shifted}`]);
    // Same local resource at distinct authored offsets must still deduplicate.
    const duplicated = compile('/three', `${keyframes}\r\n${shifted}`);
    expect(snapshotSemanticView(duplicated)).toEqual(snapshotSemanticView(baseline));
    expect(JSON.stringify(baseline)).not.toContain('/one');
  });

  it('shares identical global resources across Modules despite source offsets and keeps conflicts transactional', () => {
    const source = '@property --size { syntax: "<length>"; inherits: false; initial-value: 1px; } ' +
      '@font-face { font-family: Demo; src: url(demo.woff2); }';
    const compiler = createGssCompilerSession({ projectRoot: '/private/project' });
    const first = '/private/project/a.gss';
    const second = '/private/project/b.gss';
    expect(compiler.replaceStylesheet({ id: first, source }).committed).toBe(true);
    expect(compiler.replaceStylesheet({ id: second, source: `\r\n${source.replace('1px;', '/*😀*/ 1px;')}` }).committed).toBe(true);
    const shared = compiler.finalize();
    expect(shared.report.resources).toBe(2);
    expect(shared.manifest.resources.map(({ sources }) => sources)).toEqual([['a.gss', 'b.gss'], ['a.gss', 'b.gss']]);
    expect(JSON.stringify(shared)).not.toContain('/private');
    expect(compiler.replaceStylesheet({ id: second, source: source.replace('1px;', '2px;') })).toMatchObject({
      committed: false, generation: 2, diagnostics: [{ code: 'GSS1301', phase: 'registry', id: second }]
    });
    expect(compiler.finalize()).toEqual(shared);
  });
});

it('retains complete pre-seam public output goldens for nesting, resources and preserved fallback', () => {
  // Captured from clean baseline 6864013 before the parser/composition changes.
  const cases = JSON.parse(readFileSync(new URL('./fixtures/parser-seam-baseline.json', import.meta.url), 'utf8')) as {
    source: string; result: unknown; snapshot: unknown;
  }[];
  for (const fixture of cases) {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    expect(compiler.replaceStylesheet({ id: '/project/card.gss', source: fixture.source })).toEqual(fixture.result);
    const snapshot = compiler.finalize();
    expect(snapshotSemanticView(snapshot)).toEqual(fixture.snapshot);
    expect(snapshot.sourceMap.sourcesContent).toEqual([fixture.source]);
  }
});

it.each(['\uFEFF', '\uFFFE'])('keeps public outputs unchanged for a leading %j marker', (marker) => {
  const source = '.card { & .icon, & .badge { color:red; } } ' +
    '@keyframes pulse { from { width:1px; } to { width:2px; } }';
  const compiler = createGssCompilerSession({ projectRoot: '/project' });
  const baseline = createGssCompilerSession({ projectRoot: '/project' });
  const id = '/project/card.gss';
  const expected = baseline.replaceStylesheet({ id, source });
  expect(expected.committed).toBe(true);
  expect(compiler.replaceStylesheet({ id, source: marker + source })).toEqual(expected);
  const shifted = compiler.finalize();
  const original = baseline.finalize();
  expect(snapshotSemanticView(shifted)).toEqual(snapshotSemanticView(original));
  expect(shifted.sourceMap.sourcesContent).toEqual([marker + source]);
});
