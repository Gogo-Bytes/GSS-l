import { describe, expect, it } from 'vitest';
import { createGssCompilerSession } from '../src/index.js';

describe('V2 Zero-Blocking Universal Atomic CSS Contract', () => {
  it('passes top-level pure global rules through intact with asset binding while atomizing local classes', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const result = session.replaceStylesheet({
      id: '/project/Global.gss',
      source: `
        :root { --accent: #0f766e; }
        *, *::before, *::after { box-sizing: border-box; }
        body { margin: 0; background-image: url("./bg.svg"); }
        .shell { color: var(--accent); }
      `,
      assetReferences: [{ url: './bg.svg', identity: 'assets/bg.svg' }]
    });
    expect(result).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    const snapshot = session.finalize({ resolveAssetUrl: (id) => `/${id}` });
    expect(snapshot.css).toContain(':root {\n  --accent: #0f766e;\n}');
    expect(snapshot.css).toContain('*, *::before, *::after {\n  box-sizing: border-box;\n}');
    expect(snapshot.css).toContain('body {\n  margin: 0;\n  background-image: url("/assets/bg.svg");\n}');
    expect(snapshot.manifest.preservedRules).toHaveLength(3);
    expect(snapshot.manifest.rules).toHaveLength(1);
    expect(Object.keys(result.module!.scopeSchema.exports)).toEqual(['shell']);
  });

  it('atomizes bare-tag descendants without :global() and deduplicates them across files', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const card = session.replaceStylesheet({
      id: '/project/Card.gss',
      source: '.card p { margin: 0; line-height: 1.6; } .card > ul > li:first-child { font-weight: 700; }'
    });
    const article = session.replaceStylesheet({
      id: '/project/Article.gss',
      source: '.article p { margin: 0; line-height: 1.6; } .article > ul > li:first-child { font-weight: 700; }'
    });
    expect(card.committed && article.committed).toBe(true);
    expect(card.diagnostics).toEqual([]);
    expect(article.diagnostics).toEqual([]);
    expect(card.module!.scopeSchema.exports.card!.selfClassName).toBe(
      article.module!.scopeSchema.exports.article!.selfClassName
    );
    const snapshot = session.finalize();
    expect(snapshot.manifest.rules).toHaveLength(3);
    expect(snapshot.manifest.rules.every((r) => r.sources.length === 2)).toBe(true);
  });

  it('distributes nested selector lists cleanly without GSS1101 errors', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/Nested.gss',
      source: '.card, .panel { padding: 12px; & .title, & .subtitle { color: navy; } }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const exports = result.module!.scopeSchema.exports;
    expect(exports.card!.targets.title!.selfClassName).toBe(exports.panel!.targets.title!.selfClassName);
    expect(exports.card!.targets.title!.selfClassName).toBe(exports.card!.targets.subtitle!.selfClassName);
  });

  it('atomizes unknown, vendor, and future CSS properties directly and deduplicates across modules', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const a = session.replaceStylesheet({
      id: '/project/A.gss',
      source: '.a { future-property: 42; -webkit-line-clamp: 2; text-box-trim: trim-both; }'
    });
    const b = session.replaceStylesheet({
      id: '/project/B.gss',
      source: '.b { future-property: 42; -webkit-line-clamp: 2; text-box-trim: trim-both; }'
    });
    expect(a.committed && b.committed).toBe(true);
    expect(a.module!.scopeSchema.exports.a!.selfClassName).toBe(
      b.module!.scopeSchema.exports.b!.selfClassName
    );
    expect(session.finalize().manifest.rules).toHaveLength(3);
  });

  it('orders coactive equal-specificity states and pseudo-elements by authored order in both directions', () => {
    const forward = createGssCompilerSession({ projectRoot: '/project' });
    forward.replaceStylesheet({
      id: '/project/A.gss',
      source: '.btn:hover { color: red; } .btn:focus { color: blue; } .btn:hover::before { content: "h"; } .btn:focus::before { content: "f"; }'
    });
    expect(
      forward.finalize().manifest.rules.filter((r) => r.property === 'color').map((r) => r.value)
    ).toEqual(['red', 'blue']);
    expect(
      forward.finalize().manifest.rules.filter((r) => r.property === 'content').map((r) => r.value)
    ).toEqual(['"h"', '"f"']);

    const reverse = createGssCompilerSession({ projectRoot: '/project' });
    reverse.replaceStylesheet({
      id: '/project/A.gss',
      source: '.btn:focus { color: blue; } .btn:hover { color: red; } .btn:focus::before { content: "f"; } .btn:hover::before { content: "h"; }'
    });
    expect(
      reverse.finalize().manifest.rules.filter((r) => r.property === 'color').map((r) => r.value)
    ).toEqual(['blue', 'red']);
    expect(
      reverse.finalize().manifest.rules.filter((r) => r.property === 'content').map((r) => r.value)
    ).toEqual(['"f"', '"h"']);
  });

  it.each(['media', 'container'])('keeps @%s breakpoints stable when an unrelated compound query is registered first', (kind) => {
    const card = {
      id: '/project/Card.gss',
      source: `.card { display: block }
        @${kind} (min-width: 640px) { .card { color: red } }
        @${kind} (min-width: 1024px) { .card { color: blue } }`
    };
    const other = {
      id: '/project/Other.gss',
      source: `@${kind} (min-width: 1200px) and (orientation: landscape) { .extra { opacity: .8 } }`
    };
    const compile = (modules: (typeof card)[]) => {
      const session = createGssCompilerSession({ projectRoot: '/project' });
      for (const mod of modules) expect(session.replaceStylesheet(mod).committed).toBe(true);
      return session.finalize();
    };
    const forward = compile([card, other]);
    const reverse = compile([other, card]);
    const colors = reverse.manifest.rules.filter((r) => r.property === 'color').map((r) => r.value);
    expect(colors).toEqual(['red', 'blue']);
    expect(reverse.css).toBe(forward.css);
  });

  it('sorts zero-config responsive @media breakpoints (mobile-first ascending, desktop-first descending) and @layer statements cleanly', () => {
    const mobileFirst = createGssCompilerSession({ projectRoot: '/project' });
    const mfResult = mobileFirst.replaceStylesheet({
      id: '/project/Responsive.gss',
      source: `
        @layer utilities, base;
        @media (min-width: 1024px) { .box { width: 960px; } }
        @media (min-width: 640px) { .box { width: 600px; } }
        @media (min-width: 48rem) { .box { width: 720px; } }
      `
    });
    expect(mfResult).toMatchObject({ committed: true, diagnostics: [] });
    expect(mobileFirst.finalize().manifest.rules.map((r) => r.value)).toEqual([
      '600px',
      '720px',
      '960px'
    ]);

    const desktopFirst = createGssCompilerSession({ projectRoot: '/project' });
    const dfResult = desktopFirst.replaceStylesheet({
      id: '/project/Desktop.gss',
      source: `
        @media (max-width: 640px) { .box { width: 100%; } }
        @media (max-width: 1024px) { .box { width: 900px; } }
        @media (max-width: 768px) { .box { width: 700px; } }
      `
    });
    expect(dfResult).toMatchObject({ committed: true, diagnostics: [] });
    expect(desktopFirst.finalize().manifest.rules.map((r) => r.value)).toEqual([
      '900px',
      '700px',
      '100%'
    ]);
  });
});
