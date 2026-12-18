import postcss, { CssSyntaxError } from 'postcss';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createGssCompilerSession,
  discoverStylesheetAssets,
  type GssDiagnostic,
  type GssSourceRange
} from '../src/index.js';
import { snapshotSemanticView } from './snapshot-semantic-view.js';

const id = '/private/project/card.gss';
const session = () => createGssCompilerSession({ projectRoot: '/private/project' });

it('exports an optional, backward-compatible source range', () => {
  expectTypeOf<GssSourceRange>().toEqualTypeOf<{ start: number; end: number }>();
  expectTypeOf<GssDiagnostic['range']>().toEqualTypeOf<GssSourceRange | undefined>();
  const legacy: GssDiagnostic = {
    code: 'custom',
    severity: 'error',
    phase: 'parse',
    message: 'Invalid',
    id
  };
  expect(legacy).not.toHaveProperty('range');
});

describe('public diagnostic source ranges', () => {
  it.each(
    ['\n', '\r\n'].flatMap((newline) => ['', '\uFEFF', '\uFFFE'].map((bom) => [newline, bom]))
  )('locates real CSS syntax in original UTF-16 input (%j, %j)', (newline, bom) => {
    const prefix = `${bom}.valid { content: "😀"; }${newline}`;
    const source = `${prefix}.bad { broken }`;
    const start = prefix.length + 7;
    const compiler = session();
    const result = compiler.replaceStylesheet({ id, source });
    expect(result.committed).toBe(false);
    expect(result.diagnostics).toMatchObject([
      {
        code: 'GSS1001',
        id,
        range: { start, end: start + 6 }
      }
    ]);
    const range = result.diagnostics[0]!.range!;
    expect(source.slice(range.start, range.end)).toBe('broken');
    expect(discoverStylesheetAssets({ id, source })).toEqual({
      urls: [],
      diagnostics: result.diagnostics
    });
  });
});

it.each([
  ['@future { .card .title { color: red } }', '@future', 'future'],
  ['@future', '@future', 'future'],
  ['.card { @future }', '@future', 'future'],
  ['.card { @apply foo; }', '@apply', 'apply'],
  ['@media all { .card { @FUTURE { color: red } } }', '@FUTURE', 'future'],
  [String.raw`@supports (display:grid) { @\66 uture.foo {} }`, '@\\66 uture', 'future'],
  ['@-moz-document url-prefix() { .card {} }', '@-moz-document', '-moz-document'],
  ['@future.foo {}', '@future', 'future'],
  ['.card { @media all { @font-face { font-family: X } } }', '@font-face', 'font-face'],
  ['@future-keyframes foo {}', '@future-keyframes', 'future-keyframes'],
  ['@keyframes spin { from { @media all { opacity: 0 } } }', '@media', 'media'],
  ['@page { @future {} }', '@future', 'future'],
  ['@namespace s "urn:svg";', '@namespace', 'namespace']
])('rejects unsupported structure at the original at-keyword in %s', (css, keyword, name) => {
  const compiler = session();
  const valid = '.original { color: green }';
  expect(compiler.replaceStylesheet({ id, source: valid }).committed).toBe(true);
  const previous = compiler.finalize();
  const source = `\uFEFF.new { content: "😀"; background: url(missing.svg) }\r\n${css}`;
  const start = source.indexOf(keyword);
  const result = compiler.replaceStylesheet({ id, source });
  expect(result).toMatchObject({
    committed: false,
    diagnostics: [
      {
        id,
        code: 'GSS1002',
        severity: 'error',
        phase: 'parse',
        message: expect.stringContaining(`@${name}`),
        range: { start, end: start + keyword.length }
      }
    ]
  });
  expect(discoverStylesheetAssets({ id, source })).toEqual({
    urls: [],
    diagnostics: result.diagnostics
  });
  expect(compiler.finalize()).toEqual(previous);
});

it.each(['.good, .bad)', '.good, .bad[=x]', '.good, .bad:'])(
  'attributes selector diagnostics to the enclosing authored nested rule: %s',
  (selector) => {
    const nested = `& ${selector.replaceAll(', ', ', & ')} { color: blue; }`;
    const prefix = '\uFEFF.outer { content: "😀";\r\n  ';
    const source = `${prefix}${nested}\r\n}`;
    const result = session().replaceStylesheet({ id, source });
    expect(result.committed).toBe(false);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]!.range).toEqual({
      start: prefix.length,
      end: prefix.length + nested.length
    });
    const range = result.diagnostics[0]!.range!;
    expect(source.slice(range.start, range.end)).toBe(nested);
    expect(discoverStylesheetAssets({ id, source }).diagnostics).toEqual(result.diagnostics);
  }
);

it('compiles repeated declarations across all:unset cleanly without GSS1204 diagnostics', () => {
  const compiler = session();
  const source =
    '.outer { & .one, & .two { color: red !important; width: 1px; all:unset; color: blue !important; width: 2px; } }';
  const result = compiler.replaceStylesheet({ id, source });
  expect(result).toMatchObject({ id, committed: true, diagnostics: [] });
});

it('uses caller coordinates even when a valid inline map redirects the syntax error upstream', () => {
  const map = encodeURIComponent(
    JSON.stringify({
      version: 3,
      sources: ['other.gss'],
      sourcesContent: ['unrelated upstream text'],
      names: [],
      mappings: 'AAAA;AAAA;AAAA'
    })
  );
  const prefix = '\uFEFF.valid { content: "😀"; }\r\n.bad { ';
  const source = `${prefix}broken }\r\n/*# sourceMappingURL=data:application/json,${map} */`;
  const result = session().replaceStylesheet({ id, source });
  expect(result.diagnostics).toMatchObject([
    {
      code: 'GSS1001',
      id,
      range: { start: prefix.length, end: prefix.length + 6 }
    }
  ]);
  const range = result.diagnostics[0]!.range!;
  expect(source.slice(range.start, range.end)).toBe('broken');
  expect(discoverStylesheetAssets({ id, source }).diagnostics).toEqual(result.diagnostics);
});

it.each(['?', 'AA'])(
  'omits lazy map-helper ranges during nested selector validation (%s)',
  (mappings) => {
    const map = encodeURIComponent(
      JSON.stringify({ version: 3, sources: ['other.gss'], names: [], mappings })
    );
    const source = `.outer { & .bad[=x] { color:/*# sourceMappingURL=data:application/json,${map} */ blue; } }`;
    const result = session().replaceStylesheet({ id, source });
    expect(result.committed).toBe(false);
    expect(result.diagnostics).toMatchObject([{ code: 'GSS1001', id }]);
    expect(result.diagnostics[0]).not.toHaveProperty('range');
    expect(discoverStylesheetAssets({ id, source }).diagnostics).toEqual(result.diagnostics);
  }
);

it('reports the parser point for an unclosed block without guessing a token length', () => {
  const source = '\uFEFF\r\n.card { content: "😀";';
  const result = session().replaceStylesheet({ id, source });
  expect(result.diagnostics[0]!.range).toEqual({ start: 3, end: 3 });
});

// These controlled adapter errors exercise public omission/point guarantees for
// parser coordinate shapes that real PostCSS does not reliably produce on demand.
it.each([
  ['unknown origin', undefined],
  ['upstream-only origin', { source: 'upstream', line: 1, column: 1 }],
  ['zero line', { line: 0, column: 1 }],
  ['fractional column', { line: 1, column: 1.5 }],
  ['missing column', { line: 1 }],
  ['beyond line', { line: 1, column: 1000 }],
  ['beyond source', { line: 9, column: 1 }],
  ['partial end', { line: 1, column: 1, endLine: 1 }],
  ['reversed end', { line: 1, column: 4, endLine: 1, endColumn: 1 }],
  ['split start surrogate', { line: 1, column: 20 }],
  ['split end surrogate', { line: 1, column: 1, endLine: 1, endColumn: 20 }]
] as const)('omits unreliable CSS syntax ranges: %s', (_label, coordinates) => {
  const source = '.card { content: "😀"; }';
  const error = new CssSyntaxError('controlled', 1, 1, source);
  if (coordinates) {
    Object.assign(error, { input: { source, ...coordinates } });
  }
  const parser = vi.spyOn(postcss, 'parse').mockImplementation(() => {
    throw error;
  });
  try {
    const result = session().replaceStylesheet({ id, source });
    expect(result.diagnostics).toMatchObject([{ code: 'GSS1001', id }]);
    expect(result.diagnostics[0]).not.toHaveProperty('range');
    expect(discoverStylesheetAssets({ id, source }).diagnostics).toEqual(result.diagnostics);
  } finally {
    parser.mockRestore();
  }
});

it('retains a genuinely reported EOF point, with no fabricated final character', () => {
  const source = '\uFEFF.card { content: "😀"; }\r\n';
  const error = new CssSyntaxError('controlled');
  Object.assign(error, { input: { source: source.slice(1), line: 2, column: 1 } });
  const parser = vi.spyOn(postcss, 'parse').mockImplementation(() => {
    throw error;
  });
  try {
    const result = session().replaceStylesheet({ id, source });
    expect(result.diagnostics[0]!.range).toEqual({ start: source.length, end: source.length });
    expect(discoverStylesheetAssets({ id, source }).diagnostics).toEqual(result.diagnostics);
  } finally {
    parser.mockRestore();
  }
});

it('does not attribute resource/registry or cross-candidate errors to an unrelated first rule', () => {
  const compiler = session();
  const registration =
    '@property --size { syntax: "<length>"; inherits: false; initial-value: 1px; }';
  expect(
    compiler.replaceStylesheet({ id: '/private/project/other.gss', source: registration }).committed
  ).toBe(true);
  const previous = compiler.finalize();
  for (const source of [`.unrelated { color: red; } ${registration.replace('1px', '2px')}`]) {
    const result = compiler.replaceStylesheet({ id, source });
    expect(result.committed).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThan(0);
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic).not.toHaveProperty('range');
    }
    expect(compiler.finalize()).toEqual(previous);
  }
});

it('retains successful output, names, manifest and resource identity when original positions shift', () => {
  const source =
    '.card { & .icon, & .badge { color:red; } } ' +
    '@keyframes pulse { from { width:1px; } to { width:2px; } } ' +
    '@font-face { font-family: Demo; src:url(demo.woff2); }';
  const baseline = session();
  const expected = baseline.replaceStylesheet({ id, source });
  expect(expected.committed).toBe(true);
  for (const shifted of ['\n', '\r\n', '\uFEFF', '\uFFFE']) {
    const compiler = session();
    const relocated = shifted + source.replace('color:red;', 'color:/*😀*/ red;');
    expect(compiler.replaceStylesheet({ id, source: relocated })).toEqual(expected);
    const current = compiler.finalize();
    const original = baseline.finalize();
    expect(snapshotSemanticView(current)).toEqual(snapshotSemanticView(original));
    expect(current.sourceMap.sourcesContent).toEqual([relocated]);
  }
});

it('compiles identical repeated declarations across all:unset without GSS1204 errors', () => {
  const source =
    '.one { color:red; all:unset; color:red; } .two { color:red; all:unset; color:red; }';
  const result = session().replaceStylesheet({ id, source });
  expect(result).toMatchObject({ committed: true, diagnostics: [] });
});

it('keeps Asset binding diagnostics unranged rather than borrowing a candidate location', () => {
  const source = '.unrelated { color:red; } .card { background-image:url(image.svg); }';
  const result = session().replaceStylesheet({
    id,
    source,
    assetReferences: [{ url: 'image.svg', identity: '' }]
  });
  expect(result.committed).toBe(false);
  expect(result.diagnostics).toMatchObject([{ code: 'GSS1501' }]);
  expect(result.diagnostics[0]).not.toHaveProperty('range');
});
