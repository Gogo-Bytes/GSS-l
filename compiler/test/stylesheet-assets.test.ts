import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import {
  hoistImportHeaderLayers,
  inspectExternalCss
} from '../src/application/external-css-assets.js';
import { createGssCompilerSession, discoverStylesheetAssets } from '../src/index.js';

describe('stylesheet Asset references', () => {
  const assets = (...urls: string[]) => urls.map((url) => ({ kind: 'asset', url }));

  it('binds quoted and url() imports without rewriting the remaining import conditions', () => {
    const id = '/project/A.gss';
    const source =
      '@import "./a.css" layer(theme) screen; @import url(./b.css) print; .a{color:red}';
    expect(discoverStylesheetAssets({ id, source }).dependencies).toEqual([
      { kind: 'import', url: './a.css' },
      { kind: 'import', url: './b.css' }
    ]);
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id,
      source,
      assetReferences: [
        { kind: 'import', url: './a.css', identity: 'a' },
        { kind: 'import', url: './b.css', identity: 'b' }
      ]
    });
    expect(result.diagnostics).toEqual([]);
    const { css } = session.finalize({ resolveAssetUrl: (key) => '/assets/' + key + '.css' });
    expect(css).toContain('@import url("/assets/a.css") layer(theme) screen;');
    expect(css).toContain('@import url("/assets/b.css") print;');
  });

  it('never binds URLs in import conditions, even with an empty import target', () => {
    const id = '/project/Card.gss';
    const source =
      '@import "" supports(background:url(only.svg)); @import url() supports(background:url(shared.svg)); .card{background:url(shared.svg)}';
    expect(discoverStylesheetAssets({ id, source }).dependencies).toEqual(assets('shared.svg'));
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(
      session.replaceStylesheet({
        id,
        source,
        assetReferences: [{ kind: 'asset', url: 'shared.svg', identity: 'icon' }]
      }).committed
    ).toBe(true);
    const { css } = session.finalize({ resolveAssetUrl: () => '/out/icon.svg' });
    expect(css).toContain('supports(background:url(shared.svg))');
    expect(css).toContain('url("/out/icon.svg")');
  });

  it('binds imports independently from ordinary references to the same decoded URL', () => {
    const id = '/project/Card.gss';
    const url = './theme.css?v=1#part';
    const source = String.raw`@layer base, theme;
      @import "./th\65 me.css?v=1#part" layer(theme);
      @import url(./theme.css?v=1#part) print;
      .card { --source: url("./theme.css?v=1#part") }
      body { --source: url("./theme.css?v=1#part") }`;
    const dependencies = [
      { kind: 'import', url },
      { kind: 'asset', url }
    ] as const;
    expect(discoverStylesheetAssets({ id, source })).toEqual({ dependencies, diagnostics: [] });
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const asset = { kind: 'asset', url, identity: 'raw' } as const;
    const sheet = { kind: 'import', url, identity: 'compiled' } as const;
    const render = () => session.finalize({ resolveAssetUrl: (key) => '/out/' + key + '.css' }).css;
    const result = session.replaceStylesheet({ id, source, assetReferences: [asset, sheet] });
    expect(result.module?.dependencies).toEqual(dependencies);
    const css = render();
    expect(css).toContain('@import url("/out/compiled.css") layer(theme);');
    expect(css).toContain('@import url("/out/compiled.css") print;');
    expect(css.match(/--source: url\("\/out\/raw.css"\)/g)).toHaveLength(2);
    for (const reference of [sheet, asset]) {
      expect(
        session.replaceStylesheet({ id, source, assetReferences: [reference] }).committed
      ).toBe(true);
      const partial = render();
      expect(partial).toContain(
        reference === sheet ? '@import url("/out/compiled.css")' : '--source: url("/out/raw.css")'
      );
      expect(partial).toContain(
        reference === sheet ? '--source: url("' + url + '")' : '@import url(' + url + ') print;'
      );
    }
    expect(session.getScopeSchema(id)).toEqual(result.module?.scopeSchema);
  });

  it('separates equal authored URLs by identity and resolves deployment URLs only at rendering', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const a = session.replaceStylesheet({
      id: '/project/a/Card.gss',
      source: '.card { background-image: url("./icon.svg"); }',
      assetReferences: [{ kind: 'asset', url: './icon.svg', identity: 'a/icon.svg' }]
    });
    const b = session.replaceStylesheet({
      id: '/project/b/Card.gss',
      source: '.card { background-image: url("./icon.svg"); }',
      assetReferences: [{ kind: 'asset', url: './icon.svg', identity: 'b/icon.svg' }]
    });
    expect(a.committed && b.committed).toBe(true);
    expect(a.module?.moduleCode).not.toBe(b.module?.moduleCode);
    const first = session.finalize({ resolveAssetUrl: (id) => `/one/${id}` });
    const second = session.finalize({ resolveAssetUrl: (id) => `/two/${id}` });
    expect(first.report.rules).toBe(2);
    expect(first.css).toContain('url("/one/a/icon.svg")');
    expect(first.css).toContain('url("/one/b/icon.svg")');
    expect(second.css).toContain('url("/two/a/icon.svg")');
    expect(second.manifest.rules.map((rule) => rule.className)).toEqual(
      first.manifest.rules.map((rule) => rule.className)
    );
    expect(session.getScopeSchema('/project/a/Card.gss')).toEqual(a.module?.scopeSchema);
  });
  it('updates shared Asset ownership when one Module changes identity', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source = (url: string) => `.card { background-image: url(${url}); }`;
    const asset = (url: string, identity: string) => [{ kind: 'asset', url, identity }] as const;
    expect(
      session.replaceStylesheet({
        id: '/project/a.gss',
        source: source('icon.svg'),
        assetReferences: asset('icon.svg', 'icons/one.svg')
      }).committed
    ).toBe(true);
    expect(
      session.replaceStylesheet({
        id: '/project/b.gss',
        source: source('icon.svg'),
        assetReferences: asset('icon.svg', 'icons/one.svg')
      }).committed
    ).toBe(true);
    expect(
      session.replaceStylesheet({
        id: '/project/a.gss',
        source: source('other.svg'),
        assetReferences: asset('other.svg', 'icons/two.svg')
      }).committed
    ).toBe(true);

    let snapshot = session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` });
    expect(
      snapshot.manifest.rules.find((rule) => rule.value.includes('icons/one.svg'))?.sources
    ).toEqual(['b.gss']);
    expect(
      snapshot.manifest.rules.find((rule) => rule.value.includes('icons/two.svg'))?.sources
    ).toEqual(['a.gss']);
    expect(snapshot.css).toContain('url("/out/icons/one.svg")');
    expect(snapshot.css).toContain('url("/out/icons/two.svg")');

    session.invalidate('/project/b.gss');
    snapshot = session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` });
    expect(snapshot.css).toContain('url("/out/icons/two.svg")');
    expect(snapshot.css).not.toContain('url("/out/icons/one.svg")');
  });

  it('rejects a second family owner even when identical src resolves to different files', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source = '@font-face { font-family: "Demo"; src: url(./font.woff2); }';
    expect(
      session.replaceStylesheet({
        id: '/project/a.gss',
        source,
        assetReferences: [{ kind: 'asset', url: './font.woff2', identity: 'a/font.woff2' }]
      }).committed
    ).toBe(true);
    const conflict = session.replaceStylesheet({
      id: '/project/b.gss',
      source,
      assetReferences: [{ kind: 'asset', url: './font.woff2', identity: 'b/font.woff2' }]
    });
    expect(conflict.committed).toBe(false);
    expect(conflict.diagnostics[0]?.code).toBe('GSS1301');
    const snapshot = session.finalize({ resolveAssetUrl: () => '/assets/font-hash.woff2' });
    expect(snapshot.manifest.modules).toEqual(['a.gss']);
    expect(snapshot.css).toContain('src: url("/assets/font-hash.woff2")');
  });

  it('renders bound URLs in unknown-property atomic declarations and keyframes without changing markers', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/Card.gss',
      source: `
      .card { future-paint: url(./sprite.svg#card); animation: spin 1s; }
      @keyframes spin { to { background-image: url(./sprite.svg#card); } }
    `,
      assetReferences: [{ kind: 'asset', url: './sprite.svg#card', identity: 'sprite.svg#card' }]
    });
    expect(result.module?.compilationMode).toBe('atomic');
    const css = session.finalize({ resolveAssetUrl: () => '/assets/sprite-hash.svg#card' }).css;
    expect(css.match(/url\("\/assets\/sprite-hash.svg#card"\)/g)).toHaveLength(2);
    expect(css).not.toContain('url(./sprite.svg');
    expect(session.getScopeSchema('/project/Card.gss')).toEqual(result.module?.scopeSchema);
  });

  it('does not confuse authored token text with a structured asset value', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const literal = session.replaceStylesheet({
      id: '/project/a.gss',
      source: '.card { --paint: ["",{"asset":"icon.svg"},""]; }'
    });
    const bound = session.replaceStylesheet({
      id: '/project/b.gss',
      source: '.card { --paint: url(icon.svg); }',
      assetReferences: [{ kind: 'asset', url: 'icon.svg', identity: 'icon.svg' }]
    });
    expect(literal.committed && bound.committed).toBe(true);
    const snapshot = session.finalize({ resolveAssetUrl: () => '/out/icon.svg' });
    expect(snapshot.report.rules).toBe(2);
    expect(snapshot.css).toContain('--paint: ["",{"asset":"icon.svg"},""];');
    expect(snapshot.css).toContain('--paint: url("/out/icon.svg");');
  });

  it('does not collapse distinct opaque Unicode asset identities during readable naming', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const first = session.replaceStylesheet({
      id: '/project/a.gss',
      source: '.card { background-image: url(icon.svg); }',
      assetReferences: [{ kind: 'asset', url: 'icon.svg', identity: 'caf\u00e9/icon.svg' }]
    });
    const second = session.replaceStylesheet({
      id: '/project/b.gss',
      source: '.card { background-image: url(icon.svg); }',
      assetReferences: [{ kind: 'asset', url: 'icon.svg', identity: 'cafe\u0301/icon.svg' }]
    });
    expect(first.module?.moduleCode).not.toBe(second.module?.moduleCode);
  });

  it('allocates bound identities before accumulating classes within a Module', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/a.gss',
      source:
        '.a { background-image: url(caf\u00e9.svg); } .b { background-image: url(cafe\u0301.svg); }',
      assetReferences: [
        { kind: 'asset', url: 'caf\u00e9.svg', identity: 'one.svg' },
        { kind: 'asset', url: 'cafe\u0301.svg', identity: 'two.svg' }
      ]
    });
    expect(result.committed).toBe(true);
    const scopes = result.module!.scopeSchema.exports;
    expect(scopes.a!.selfClassName).not.toBe(scopes.b!.selfClassName);
    const snapshot = session.finalize({ resolveAssetUrl: (id) => `/out/${id}` });
    expect(
      snapshot.manifest.rules.find((rule) => rule.className === scopes.a!.selfClassName)?.value
    ).toBe('url("/out/one.svg")');
  });

  it('deduplicates aliases of the same identity and keeps fragment identities distinct', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const a = session.replaceStylesheet({
      id: '/project/a.gss',
      source: '.card { background-image: url(./icon.svg#a); }',
      assetReferences: [{ kind: 'asset', url: './icon.svg#a', identity: 'icons.svg?v=1#a' }]
    });
    const b = session.replaceStylesheet({
      id: '/project/b.gss',
      source: '.card { background-image: URL("../icons.svg#a"); }',
      assetReferences: [{ kind: 'asset', url: '../icons.svg#a', identity: 'icons.svg?v=1#a' }]
    });
    session.replaceStylesheet({
      id: '/project/c.gss',
      source: '.card { background-image: url(icon.svg#b); }',
      assetReferences: [{ kind: 'asset', url: 'icon.svg#b', identity: 'icons.svg?v=1#b' }]
    });
    expect(a.module?.moduleCode).toBe(b.module?.moduleCode);
    const snapshot = session.finalize({ resolveAssetUrl: (id) => `/out/${id}` });
    expect(snapshot.report.rules).toBe(2);
    expect(snapshot.manifest.rules.find((rule) => rule.value.includes('#a'))?.sources).toEqual([
      'a.gss',
      'b.gss'
    ]);
    expect(snapshot.css).toContain('url("/out/icons.svg?v=1#b")');
  });

  it('deduplicates font aliases within the defining module only when asset identities match', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const urls = ['../fonts/demo.woff2', './demo.woff2'];
    const replace = (identity: string) =>
      session.replaceStylesheet({
        id: '/project/a.gss',
        source: urls
          .map((url) => `@font-face { font-family: "Demo"; src: url('${url}') format('woff2'); }`)
          .join('\n'),
        assetReferences: urls.map((url, i) => ({
          kind: 'asset',
          url,
          identity: i ? identity : 'fonts/demo.woff2'
        }))
      });
    expect(replace('fonts/demo.woff2').committed).toBe(true);
    expect(replace('fonts/other.woff2')).toMatchObject({
      committed: false,
      diagnostics: [{ code: 'GSS1301' }]
    });
    const snapshot = session.finalize({ resolveAssetUrl: () => '/out/demo.woff2' });
    expect(snapshot.report.resources).toBe(1);
    expect(snapshot.manifest.resources[0]?.sources).toEqual(['a.gss']);
    expect(snapshot.manifest.resources[0]?.origins).toHaveLength(2);
    expect(snapshot.css).toContain(`src: url("/out/demo.woff2") format('woff2');`);
  });

  it('transfers a font family and its asset only after the previous owner releases it', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const replace = (id: string, family: string, file: string) =>
      session.replaceStylesheet({
        id: `/project/${id}.gss`,
        source: `@font-face { font-family: "${family}"; src: url('./${file}') format('woff2'); }`,
        assetReferences: [{ kind: 'asset', url: `./${file}`, identity: `fonts/${file}` }]
      });
    expect(replace('a', 'DemoA', 'a.woff2').committed).toBe(true);
    expect(replace('b', 'DemoA', 'a.woff2')).toMatchObject({
      committed: false,
      diagnostics: [{ code: 'GSS1301' }]
    });
    expect(replace('a', 'DemoB', 'b.woff2').committed).toBe(true);
    expect(replace('b', 'DemoA', 'a.woff2').committed).toBe(true);
    let snapshot = session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` });
    expect(snapshot.manifest.resources).toMatchObject([
      { kind: 'font-face', name: '"DemoA"|normal|normal|normal|all', sources: ['b.gss'] },
      { kind: 'font-face', name: '"DemoB"|normal|normal|normal|all', sources: ['a.gss'] }
    ]);
    expect(snapshot.css).toContain('url("/out/fonts/a.woff2")');
    expect(snapshot.css).toContain('url("/out/fonts/b.woff2")');

    expect(session.invalidate('/project/b.gss')).toMatchObject({ changed: true });
    snapshot = session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` });
    expect(snapshot.manifest.resources).toMatchObject([
      { kind: 'font-face', name: '"DemoB"|normal|normal|normal|all', sources: ['a.gss'] }
    ]);
    expect(snapshot.css).toContain('url("/out/fonts/b.woff2")');
    expect(snapshot.css).not.toContain('url("/out/fonts/a.woff2")');
  });

  it('keeps a shared registered-property Asset until its last owner is removed', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const property = (name: string, url: string) =>
      `@property ${name} { syntax: "<image>"; inherits: false; initial-value: url(${url}); }`;
    const shared = {
      source: property('--image', 'icon.svg'),
      assetReferences: [{ kind: 'asset' as const, url: 'icon.svg', identity: 'icons/one.svg' }]
    };
    for (const id of ['a.gss', 'b.gss']) {
      expect(session.replaceStylesheet({ id: `/project/${id}`, ...shared }).committed).toBe(true);
    }
    const render = () => session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` });
    expect(render().manifest.resources).toMatchObject([
      { kind: 'property', name: '--image', sources: ['a.gss', 'b.gss'] }
    ]);

    expect(
      session.replaceStylesheet({
        id: '/project/a.gss',
        source: property('--other', 'other.svg'),
        assetReferences: [{ kind: 'asset', url: 'other.svg', identity: 'icons/two.svg' }]
      }).committed
    ).toBe(true);
    let snapshot = render();
    expect(snapshot.manifest.resources).toMatchObject([
      { kind: 'property', name: '--image', sources: ['b.gss'] },
      { kind: 'property', name: '--other', sources: ['a.gss'] }
    ]);
    expect(snapshot.css).toContain('url("/out/icons/one.svg")');
    expect(snapshot.css).toContain('url("/out/icons/two.svg")');

    expect(session.invalidate('/project/b.gss')).toMatchObject({ changed: true });
    snapshot = session.finalize({
      resolveAssetUrl: (identity) => {
        if (identity === 'icons/one.svg') {
          throw new Error('stale Asset requested');
        }
        return `/out/${identity}`;
      }
    });
    expect(snapshot.manifest.resources).toMatchObject([
      { kind: 'property', name: '--other', sources: ['a.gss'] }
    ]);
    expect(snapshot.css).not.toContain('icons/one.svg');
    expect(snapshot.css).toContain('url("/out/icons/two.svg")');
    session.invalidate('/project/a.gss');
    expect(session.finalize().css).toBe('');
    expect(session.finalize().manifest.resources).toEqual([]);
  });

  it('retains shared resource ownership after a failed replacement', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source =
      '@property --image { syntax: "<image>"; inherits: false; initial-value: url("./demo.svg"); }';
    const assetReferences = [
      { kind: 'asset', url: './demo.svg', identity: 'icons/demo.svg' }
    ] as const;
    expect(
      session.replaceStylesheet({ id: '/project/a.gss', source, assetReferences }).committed
    ).toBe(true);
    expect(
      session.replaceStylesheet({ id: '/project/b.gss', source, assetReferences }).committed
    ).toBe(true);
    const previous = session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` });

    const failed = session.replaceStylesheet({ id: '/project/a.gss', source: '.card { broken }' });
    expect(failed).toMatchObject({ committed: false, diagnostics: [{ code: 'GSS1001' }] });
    expect(session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` })).toEqual(
      previous
    );
    expect(
      session.finalize({ resolveAssetUrl: (identity) => `/out/${identity}` }).manifest.resources[0]
        ?.sources
    ).toEqual(['a.gss', 'b.gss']);
  });

  it.each([
    '.card { background-image: url(icon.svg); }',
    '.card { future-paint: url(icon.svg); }',
    '@font-face { font-family: "Demo"; src: url(icon.svg); }',
    '@keyframes spin { to { background-image: url(icon.svg); } }',
    '@property --image { syntax: "<image>"; inherits: false; initial-value: url(icon.svg); }'
  ])('fails unresolved rendering without mutating committed state: %s', (source) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/a.gss',
      source,
      assetReferences: [{ kind: 'asset', url: 'icon.svg', identity: 'icon.svg' }]
    });
    expect(result.committed).toBe(true);
    expect(() => session.finalize()).toThrow(/Missing output URL/);
    expect(() => session.finalize({ resolveAssetUrl: () => '' })).toThrow(/Missing output URL/);
    const valid = session.finalize({ resolveAssetUrl: () => '/out/icon.svg' });
    expect(valid.generation).toBe(result.generation);
    expect(valid.css).toContain('url("/out/icon.svg")');
    session.invalidate('/project/a.gss');
    expect(session.finalize().css).toBe('');
  });

  it('renders current-state, relation and observed declarations through the same asset protocol', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/a.gss',
      source: `
      .card:hover { background-image: url(icon.svg); }
      .card > .icon { mask-image: url(icon.svg); }
      .card:has(.badge:hover) { background-image: url(icon.svg); }
    `,
      assetReferences: [{ kind: 'asset', url: 'icon.svg', identity: 'icon.svg' }]
    });
    expect(result.committed).toBe(true);
    const snapshot = session.finalize({ resolveAssetUrl: () => '/out/icon.svg' });
    expect(snapshot.report.rules).toBe(3);
    expect(snapshot.css.match(/url\("\/out\/icon.svg"\)/g)).toHaveLength(3);
    expect(snapshot.css).toContain(':hover');
    expect(snapshot.css).toContain(':has(');
  });

  it('quotes rendered URLs without allowing CSS injection and resolves each identity once per snapshot', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    session.replaceStylesheet({
      id: '/project/a.gss',
      source: '.card { background-image: url(icon.svg); }',
      assetReferences: [{ kind: 'asset', url: 'icon.svg', identity: 'icon.svg' }]
    });
    const url = '/assets/a"); color: red; } /*\\\n.svg';
    let calls = 0;
    const snapshot = session.finalize({
      resolveAssetUrl: () => {
        calls += 1;
        return url;
      }
    });
    expect(calls).toBe(1);
    const declarations: string[] = [];
    postcss.parse(snapshot.css).walkDecls((declaration) => {
      declarations.push(declaration.prop);
    });
    expect(declarations).toEqual(['background-image']);
    const decoded = discoverStylesheetAssets({
      id: '/project/output.gss',
      source: `.card { background-image: ${snapshot.manifest.rules[0]!.value}; }`
    });
    expect(decoded.dependencies).toEqual(assets(url));
    expect(decoded.diagnostics).toEqual([]);
  });

  it('excludes trailing comments from quoted URLs but retains comment-like path characters', () => {
    const source = `.card { background-image: url("./icon.svg"/**/), url('./ic/*a*/on.svg'), url(./ic/*b*/on.svg); }`;
    expect(discoverStylesheetAssets({ id: '/project/Card.gss', source })).toEqual({
      dependencies: assets('./icon.svg', './ic/*a*/on.svg', './ic/*b*/on.svg'),
      diagnostics: []
    });
  });

  it('preserves unbound data, remote and fragment URLs and ignores URL-like text', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source = `.card { background-image: url("data:image/png;base64,AAAA"), url(https://example.test/a.svg?q=1#x), url(#mask); content: "url(fake.svg)"; }`;
    const result = session.replaceStylesheet({ id: '/project/a.gss', source });
    expect(result.module?.dependencies).toEqual(
      assets('data:image/png;base64,AAAA', 'https://example.test/a.svg?q=1#x', '#mask')
    );
    const snapshot = session.finalize({
      resolveAssetUrl: () => {
        throw new Error('Must not resolve unbound URLs.');
      }
    });
    expect(snapshot.css).toContain('url(#mask)');
    expect(snapshot.css).toContain('"url(fake.svg)"');
  });

  it.each([
    [String.raw`u\72l(./a.svg)`, './a.svg'],
    [String.raw`url(./a\ )`, './a '],
    [String.raw`im\61ge-set("./a.svg" 1x type("image/svg+xml"))`, './a.svg'],
    [String.raw`url("a\20 b.svg"/**/)`, 'a b.svg'],
    [String.raw`url(a\)b.svg)`, 'a)b.svg']
  ])('binds the complete static reference in %s', (text, url) => {
    const id = '/project/Card.gss',
      source = `.card{background-image:${text};content:"url(fake)"}`;
    expect(discoverStylesheetAssets({ id, source })).toEqual({
      dependencies: assets(url),
      diagnostics: []
    });
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(
      session.replaceStylesheet({
        id,
        source,
        assetReferences: [{ kind: 'asset', url, identity: 'image' }]
      }).committed
    ).toBe(true);
    const css = session.finalize({ resolveAssetUrl: () => '/assets/real.svg' }).css;
    expect(css).toContain('url("/assets/real.svg")');
    expect(css).toContain('content: "url(fake)"');
  });

  it.each([
    ['url(./a b.svg)', './a b.svg'],
    ['url("a" "b")', '"a" "b"'],
    ['url(var(--pic))', 'var(--pic'],
    ['foo\u00a0url("./no.svg")', './no.svg'],
    ['type("font/woff2")', 'font/woff2'],
    ['url( /*not a quoted URL*/ "a")', 'a']
  ])(
    'does not repair %s into a loadable URL or commit an unmatched explicit binding',
    (text, url) => {
      const id = '/project/Card.gss',
        source = `.card{background-image:${text}}`;
      expect(discoverStylesheetAssets({ id, source })).toEqual({
        dependencies: [],
        diagnostics: []
      });
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const good = session.replaceStylesheet({ id, source });
      expect(good.committed).toBe(true);
      const before = session.finalize();
      expect(before.css).toContain(text);
      expect(
        session.replaceStylesheet({
          id,
          source,
          assetReferences: [{ kind: 'asset', url, identity: 'fake' }]
        })
      ).toMatchObject({
        committed: false,
        generation: good.generation,
        diagnostics: [{ code: 'GSS1501' }]
      });
      expect(session.finalize()).toEqual(before);
    }
  );

  it.each(['./a{.svg', './a[.svg', './a/*[.svg'])(
    'keeps %s inside the URL rather than opening a CSS block or comment',
    (path) => {
      const id = '/project/Card.gss';
      const value = String.raw`u\72l(${path}), url(./b.svg) !important`;
      const source = `.card{background-image:${value}}`;
      expect(discoverStylesheetAssets({ id, source })).toEqual({
        dependencies: assets(path, './b.svg'),
        diagnostics: []
      });
      const session = createGssCompilerSession({ projectRoot: '/project' });
      expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
      expect(session.finalize().css).toContain(`background-image: ${value};`);
      expect(
        session.replaceStylesheet({
          id,
          source,
          assetReferences: [
            { kind: 'asset', url: path, identity: 'a' },
            { kind: 'asset', url: './b.svg', identity: 'b' }
          ]
        }).committed
      ).toBe(true);
      expect(session.finalize({ resolveAssetUrl: (key) => `/${key}.svg` }).css).toContain(
        'url("/a.svg"), url("/b.svg") !important;'
      );
    }
  );

  it('uses decoded binding keys and does not retain mutable caller references', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const reference = { kind: 'asset' as const, url: './a b.svg', identity: 'assets/a b.svg' };
    const result = session.replaceStylesheet({
      id: '/project/a.gss',
      source: '.card { future-paint: url("./a\\20 b.svg"); }',
      assetReferences: [reference]
    });
    expect(result.committed).toBe(true);
    expect(result.module?.dependencies).toEqual(assets('./a b.svg'));
    reference.identity = 'changed.svg';
    const snapshot = session.finalize({ resolveAssetUrl: (id) => `/out/${id}` });
    expect(snapshot.css).toContain('url("/out/assets/a b.svg")');
  });

  it('returns parse diagnostics during discovery without a session or IO', () => {
    const result = discoverStylesheetAssets({ id: '/project/broken.gss', source: '.card {' });
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: '/project/broken.gss', severity: 'error' })
      ])
    );
  });

  it.each(['IMAGE-SET', '-WEBKIT-IMAGE-SET'])(
    'binds %s candidates in source order, preserving descriptors and ordinary strings',
    (imageSet) => {
      const id = '/project/Card.gss';
      const source = `.card {
      background-image: ${imageSet}('./a.svg' type("image/svg+xml"), url(./b.svg) 2x, /* hi */ "./c\\20 d.svg" 3x);
      content: "./a.svg";
    }`;
      const urls = ['./a.svg', './b.svg', './c d.svg'];
      expect(discoverStylesheetAssets({ id, source })).toEqual({
        dependencies: assets(...urls),
        diagnostics: []
      });
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const result = session.replaceStylesheet({
        id,
        source,
        assetReferences: urls.map((url) => ({ kind: 'asset', url, identity: url.slice(2) }))
      });
      expect(result.committed).toBe(true);
      const css = session.finalize({ resolveAssetUrl: (name) => `/out/${name}` }).css;
      expect(css).toMatch(
        /url\("\/out\/a\.svg"\) type\("image\/svg\+xml"\), url\("\/out\/b\.svg"\) 2x, .*url\("\/out\/c d\.svg"\) 3x/
      );
      expect(css).toContain('content: "./a.svg"');
    }
  );

  it.each([
    [{ url: './icon.svg', identity: 'legacy' }],
    [{ kind: 'constructor', url: './icon.svg', identity: 'unknown' }],
    [{ kind: 'import', url: './icon.svg', identity: 'sheet' }],
    [{ kind: 'asset', url: '', identity: 'icon.svg' }],
    [{ kind: 'asset', url: './icon.svg', identity: '' }],
    [
      { kind: 'asset', url: './icon.svg', identity: 'one.svg' },
      { kind: 'asset', url: './icon.svg', identity: 'two.svg' }
    ],
    [{ kind: 'asset', url: './typo.svg', identity: 'icon.svg' }]
  ] as const)('rejects invalid bindings transactionally: %j', (...assetReferences) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/Card.gss';
    const prior = session.replaceStylesheet({ id, source: '.card { color: red; }' });
    const snapshot = session.finalize();
    const result = session.replaceStylesheet({
      id,
      source: '.card { background-image: url(./icon.svg); }',
      // @ts-expect-error JavaScript callers can omit kind or supply an unknown kind.
      assetReferences
    });
    expect(result.committed).toBe(false);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'GSS1501', severity: 'error' })])
    );
    expect(session.finalize()).toEqual(snapshot);
    expect(session.getScopeSchema(id)).toEqual(prior.module?.scopeSchema);
  });

  it('discovers decoded URLs in declarations, keyframes and font faces without reading files', () => {
    const result = discoverStylesheetAssets({
      id: '/project/Card.gss',
      source: `
      .card { background-image: url("./icons/a\\20 b.svg?theme=dark#icon"); content: "url(fake.png)"; }
      @keyframes spin { to { background-image: URL(./frame.png); } }
      @font-face { font-family: "Demo"; src: url('./font.woff2') format('woff2'); }
    `
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.dependencies).toEqual(
      assets('./icons/a b.svg?theme=dark#icon', './frame.png', './font.woff2')
    );
  });

  it('losslessly rewrites external CSS imports and assets while ignoring post-rule imports and comments', () => {
    const source = [
      '\uFEFF@charset "UTF-8";',
      '/* @import "./commented.css"; */',
      '@layer base, theme;',
      '@im\\70ort "./th\\65 me.css?v=1#top" layer(theme) supports(background: url("./ignored.svg"));',
      '@import"./min.css";',
      '@impor\\74 "./hex.css";',
      '@import url(./other.css) (min-width: 600px);',
      '@-moz-document url-prefix() { .vendor { background: u\\72l(./a[.svg); } }',
      '.card { --v: 2px /*sp*/ 5px; background-image: image-set("./hi.png" 2x, url("./lo.png") 1x); content: "url(./text.svg)"; }',
      '@import "./late.css";'
    ].join('\n');
    const inspected = inspectExternalCss(source, '/project/entry.css');
    expect(inspected.dependencies).toEqual([
      { kind: 'import', url: './theme.css?v=1#top' },
      { kind: 'import', url: './min.css' },
      { kind: 'import', url: './hex.css' },
      { kind: 'import', url: './other.css' },
      { kind: 'asset', url: './a[.svg' },
      { kind: 'asset', url: './hi.png' },
      { kind: 'asset', url: './lo.png' }
    ]);
    const rewritten = inspected.render(({ kind, url }) =>
      url === './other.css' ? undefined : `/out/${kind}/${url.replace(/^\.\//, '')}`
    );
    expect(rewritten.startsWith('\uFEFF@charset "UTF-8";')).toBe(true);
    expect(rewritten).toContain('/* @import "./commented.css"; */');
    expect(rewritten).toContain(
      '@im\\70ort "/out/import/theme.css?v=1#top" layer(theme) supports(background: url("./ignored.svg"));'
    );
    expect(rewritten).toContain('@import"/out/import/min.css";');
    expect(rewritten).toContain('@impor\\74 "/out/import/hex.css";');
    expect(rewritten).toContain('@import url(./other.css) (min-width: 600px);');
    expect(rewritten).toContain('background: url("/out/asset/a[.svg");');
    expect(rewritten).toContain('--v: 2px /*sp*/ 5px;');
    expect(rewritten).toContain(
      'image-set(url("/out/asset/hi.png") 2x, url("/out/asset/lo.png") 1x)'
    );
    expect(rewritten).toContain('content: "url(./text.svg)";');
    expect(rewritten).toContain('@import "./late.css";');
    const reparsed = inspectExternalCss(rewritten, '/project/out.css');
    expect(reparsed.dependencies.filter((d) => d.kind === 'import').map((d) => d.url)).toEqual([
      '/out/import/theme.css?v=1#top',
      '/out/import/min.css',
      '/out/import/hex.css',
      './other.css'
    ]);
  });

  it('hoists only header @layer statements that precede local bundler imports', () => {
    const local = [
      '@layer a, b;',
      '@import url("/abs/theme.css") layer(b);',
      '@LAYER c;',
      '@IM\\70ORT url("C:\\\\proj\\\\other.css") layer(c);',
      '@layer tail;',
      '@layer a { .x { color: blue; } }'
    ].join('\n');
    const hoisted = hoistImportHeaderLayers(
      local,
      (statement) => `./layers.css?stmt=${encodeURIComponent(statement)}`
    );
    expect(hoisted.split('\n')).toEqual([
      '@import url("./layers.css?stmt=%40layer%20a%2C%20b%3B");',
      '@import url("/abs/theme.css") layer(b);',
      '@import url("./layers.css?stmt=%40LAYER%20c%3B");',
      '@IM\\70ORT url("C:\\\\proj\\\\other.css") layer(c);',
      '@layer tail;',
      '@layer a { .x { color: blue; } }'
    ]);

    const remoteOnly = '@layer a, b;\n@import url("https://example.test/a.css") layer(b);\n';
    expect(hoistImportHeaderLayers(remoteOnly, () => '/should-not-run')).toBe(remoteOnly);
  });
});
