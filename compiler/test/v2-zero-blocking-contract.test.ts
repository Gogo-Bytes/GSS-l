import { describe, expect, it } from 'vitest';
import { createGssCompilerSession } from '../src/index.js';

describe('V2 CSS admission and atomic output', () => {
  it('keeps statement terminators and puts all imports before resource and style blocks', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const a = {
      id: '/project/A.gss',
      source: '@import "a.css"; @font-face { font-family: T; src: local(T) } body { margin: 0 }'
    };
    const b = {
      id: '/project/B.gss',
      source:
        '@import url(b.css) screen; @import "c.css"; @custom-media --big (width > 10em); @layer { .b { color: red } }'
    };
    for (const sheet of [b, a]) {
      expect(session.replaceStylesheet(sheet).diagnostics).toEqual([]);
    }
    const { css, manifest } = session.finalize();
    expect(css).toMatch(/^@import "a.css";\s+@import url\(b.css\) screen;\s+@import "c.css";/);
    expect(css).toContain('@custom-media --big (width > 10em);');
    expect(manifest.preservedRules.slice(0, 3).map((rule) => rule.moduleId)).toEqual([
      'A.gss',
      'B.gss',
      'B.gss'
    ]);
    session.invalidate(b.id);
    expect(session.finalize().css).toMatch(/^@import "a.css";\s+@font-face/);
  });

  it('preserves known native resources and treats at-keywords in declaration values as data', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source = `@page:first { @top-left { content: "@future" } }
      @font-feature-values Demo { @styleset { alt: 1 } }
      @counter-style dots { system: cyclic; symbols: "●"; suffix: " "; }
      @-webkit-keyframes spin { from { opacity: 0 } }
      /* @apply foo; */
      .card { --tokens: @future; future-prop: future(var(--tokens)); -vendor-thing: "@apply" }`;
    const result = session.replaceStylesheet({ id: '/project/A.gss', source });
    expect(result.diagnostics).toEqual([]);
    expect(result.module!.scopeSchema.exports.card).toBeDefined();
    const { css } = session.finalize();
    expect(css).toMatch(/@page\s*:first \{ @top-left \{ content: "@future" \} \}/);
    expect(css).toContain('@font-feature-values Demo { @styleset { alt: 1 } }');
    expect(css).toContain('@counter-style dots');
    expect(css).toContain('@-webkit-keyframes spin');
    expect(css).toContain('--tokens: @future');
    expect(css).toContain('future-prop: future(var(--tokens))');
    expect(css).toContain('-vendor-thing: "@apply"');
  });

  it('exports classes in Unicode and escaped layer paths without confusing dots or anonymous layers', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source = String.raw`@layer 基础, 组件;
      @layer 组件 { .card { color: blue } }
      @layer 基础 { .card { color: red } }
      @layer a\.b { .card { opacity: .5 } }
      @layer a.b { .card { opacity: .5 } }
      @layer \#tag { @layer { .card { display: flex } } }`;
    const result = session.replaceStylesheet({ id: '/project/L.gss', source });
    expect(result.module!.scopeSchema.exports.card!.selfClassName.split(' ')).toHaveLength(5);
    const { css, manifest } = session.finalize();
    expect(css.indexOf('@layer 基础')).toBeLessThan(css.indexOf('@layer 组件'));
    expect(css).not.toContain('.card');
    expect(manifest.rules).toHaveLength(5);
    expect(manifest.preservedRules).toHaveLength(0);
  });

  it('binds nested pipe selectors like their flat equivalents through conditional groups', () => {
    const compile = (source: string) => {
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const result = session.replaceStylesheet({ id: '/project/Card.gss', source });
      expect(result.diagnostics).toEqual([]);
      return { css: session.finalize().css, exports: result.module!.scopeSchema.exports };
    };
    const implicit = compile(`.card { @media all { [lang|=en] {
      [data-outside] & { color: red }
      :where(&) { opacity: .5 }
    } } }`);
    expect(implicit.css).toContain(
      `[data-outside] :is(.${implicit.exports.card!.selfClassName} [lang|=en])`
    );
    expect(implicit.css).toContain(
      `:where(:is(.${implicit.exports.card!.selfClassName} [lang|=en]))`
    );
    const flat = compile(String.raw`@media all {
      .card[lang|=en] > .a\|b { color: red }
      @scope (.card[data-key="a|b"]) { .item { color: green } }
    }`);
    expect(flat.exports.card!.targets['a|b']!.selfClassName).toBeTruthy();
    expect(flat.css).toContain('color: green');
    expect(
      compile(String.raw`.card { @media all {
      &[lang|=en] { & > .a\|b { color: red } }
      &[data-key="a|b"] { @scope (&) { .item { color: green } } }
    } }`)
    ).toEqual(flat);
  });

  it('keeps direct scope declarations in order, with zero specificity and original offsets', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source = '@scope (.panel) { color: red; :scope { color: blue } color: green; }';
    const result = session.replaceStylesheet({ id: '/project/A.gss', source });
    expect(result.diagnostics).toEqual([]);
    const marker = result.module!.scopeSchema.exports.panel!.selfClassName;
    const { css, manifest } = session.finalize();
    expect(css).toContain(`@scope (.${marker})`);
    expect(css.match(/:where\(:scope\)/g)).toHaveLength(2);
    expect(css.match(/color: \w+/g)).toEqual(['color: red', 'color: blue', 'color: green']);
    expect(manifest.preservedRules.map((r) => r.range.start)).toEqual([
      source.indexOf('color: red'),
      source.indexOf(':scope'),
      source.indexOf('color: green')
    ]);
  });

  it('carries scope declarations through nested groups without wrapping resource descriptors', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/Groups.gss';
    const source = `.panel { @scope (&) { @layer ui { @media all { @supports (display:grid) {
      @container box (width > 10px) { color: red; :scope { color: blue } color: green }
      @starting-style { opacity: 0 }
      @property --n { syntax: "<number>"; inherits: false; initial-value: 1 }
    } } } } }`;
    expect(session.replaceStylesheet({ id, source }).diagnostics).toEqual([]);
    const { css } = session.finalize();
    expect(css.match(/:where\(:scope\)/g)).toHaveLength(3);
    expect(css.match(/color: \w+/g)).toEqual(['color: red', 'color: blue', 'color: green']);
    expect(css).toMatch(/@starting-style \{\s+:where\(:scope\) \{\s+opacity: 0;/);
    expect(css).toContain('@property --n { syntax: "<number>"');
    expect(
      session.replaceStylesheet({ id, source: '@media all { color: red }' }).diagnostics
    ).toMatchObject([{ code: 'GSS1001' }]);
  });

  it('resolves the parent only in a nested scope start and binds child selectors as usual', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const source =
      '.panel { @media all { @scope (&) to (& .stop) { color: red; .card { color: blue } } } }';
    const result = session.replaceStylesheet({ id: '/project/A.gss', source });
    expect(result.diagnostics).toEqual([]);
    const { panel, stop, card } = result.module!.scopeSchema.exports;
    expect(Object.keys(result.module!.scopeSchema.exports).sort()).toEqual([
      'card',
      'panel',
      'stop'
    ]);
    const { css } = session.finalize();
    expect(css).toContain(`@scope (.${panel!.selfClassName}) to (& .${stop!.selfClassName})`);
    expect(css).toContain('@media all');
    expect(css).toContain(`.${card!.selfClassName} {`);
    expect(css).toContain('color: red;');
  });

  it('exports anonymous layer atoms and keeps each block independent across modules and updates', () => {
    const source = '@layer { .card { color: blue; opacity: .5 } } @layer { .card { color: blue } }';
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const a = '/project/A.gss';
    const b = '/project/B.gss';
    for (const id of [b, a]) {
      const result = session.replaceStylesheet({ id, source });
      expect(result.diagnostics).toEqual([]);
      expect(result.module!.scopeSchema.exports.card!.selfClassName.split(' ')).toHaveLength(3);
    }
    const snapshot = session.finalize();
    expect(snapshot.css.match(/@layer \{/g)).toHaveLength(4);
    expect(snapshot.css).not.toMatch(/@layer [^{]|\.card/);
    expect(snapshot.manifest.preservedRules).toHaveLength(0);
    expect(new Set(snapshot.manifest.rules.map((r) => r.className))).toHaveLength(6);
    expect(
      session.replaceStylesheet({ id: a, source: '@layer { .card { broken } }' }).committed
    ).toBe(false);
    expect(session.finalize()).toEqual(snapshot);
    session.replaceStylesheet({ id: b, source });
    expect(session.finalize().css).toBe(snapshot.css);
    session.invalidate(a);
    expect(session.finalize().css.match(/@layer \{/g)).toHaveLength(2);
  });

  it('groups globals, nested layers, keyframes and bound assets under the same anonymous layer', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/Layer.gss',
      source: `@layer theme {
        @layer {
          @keyframes fade { to { opacity: .5 } }
          p { color: red }
          @media all { .card { background-image: url(./tile.png) } }
          @layer inner { .card { color: blue } }
        }
      }`,
      assetReferences: [{ kind: 'asset', url: './tile.png', identity: 'tile' }]
    });
    expect(result.committed).toBe(true);
    const { css, manifest } = session.finalize({ resolveAssetUrl: (id) => '/' + id });
    expect(css).toMatch(/@layer theme \{\s*@layer \{/);
    expect(css.match(/@layer \{/g)).toHaveLength(1);
    expect(css).toContain('@layer inner {');
    expect(css).toContain('@media all {');
    expect(css).toContain('url("/tile")');
    expect(css).toContain('@keyframes fade');
    expect(css).not.toContain('.card');
    expect(manifest.resources).toHaveLength(1);
    expect(manifest.preservedRules).toHaveLength(1);
    expect(manifest.rules).toHaveLength(2);
  });

  it('keeps keyframes with identical bound URLs inside their own anonymous layers', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const layer = '@layer { @keyframes spin { to { background-image: url(bg.png) } } }';
    expect(
      session.replaceStylesheet({
        id: '/project/Frames.gss',
        source: layer + layer,
        assetReferences: [{ kind: 'asset', url: 'bg.png', identity: 'tile' }]
      }).committed
    ).toBe(true);
    const { css, manifest } = session.finalize({ resolveAssetUrl: (id) => '/' + id });
    expect(css.match(/@layer \{\s*@keyframes spin/g)).toHaveLength(2);
    expect(manifest.resources).toHaveLength(2);
  });

  it('binds @scope roots and limits to local markers without changing ownership paths', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/Scope.gss',
      source: `
        .panel { display: block }
        @scope (:is(.panel,:global(.external))[data-key=") .quoted"]) to (.stop) {
          .card { color: blue }
          p { color: red }
        }
        @scope to (.stop) { .card { padding: 1px } }
      `
    });
    expect(result.diagnostics).toEqual([]);
    const scopes = result.module!.scopeSchema.exports;
    expect(Object.keys(scopes).sort()).toEqual(['card', 'panel', 'stop']);
    expect(scopes.panel!.targets).toEqual({});
    const { css, manifest } = session.finalize();
    const display = manifest.rules.find((r) => r.property === 'display')!.className;
    const markers = scopes.panel!.selfClassName.split(' ').filter((name) => name !== display);
    expect(markers).toHaveLength(1);
    const stop = scopes.stop!.selfClassName;
    const wrapper = `@scope (:is(.${markers[0]},.external)[data-key=") .quoted"]) to (.${stop})`;
    expect(css.split(wrapper)).toHaveLength(3);
    expect(css).toContain(`@scope to (.${stop})`);
  });

  it.each(['development', 'production'] as const)(
    'shares local selector references with matching path ends only in %s',
    (namingMode) => {
      const session = createGssCompilerSession({ projectRoot: '/project', namingMode });
      const id = '/project/Refs.gss';
      const source = `.row .item { color: blue }
        .row .other { color: green }
        .item { color: red }
        .item.active { opacity: .5 }
        @scope (.item) { p { display: flex } }
        .list:has(> .item) { display: grid }`;
      const result = session.replaceStylesheet({ id, source });
      expect(result.diagnostics).toEqual([]);
      const { row, item } = result.module!.scopeSchema.exports;
      const deep = row!.targets.item!.selfClassName.split(' ');
      const shallow = item!.selfClassName.split(' ');
      const { css, manifest } = session.finalize();
      const markers = [
        css.match(/@scope \(\.([\w-]+)\)/)?.[1],
        css.match(/:has\(> \.([\w-]+)\)/)?.[1]
      ];
      for (const marker of markers) {
        expect(shallow).toContain(marker);
        expect(deep).toContain(marker);
        expect(row!.targets.other!.selfClassName.split(' ')).not.toContain(marker);
      }
      expect(new Set(markers).size).toBe(1);
      expect(manifest.rules.find((rule) => rule.property === 'opacity')!.className).toBe(
        markers[0]
      );
      expect(deep).not.toContain(manifest.rules.find((rule) => rule.value === 'red')!.className);
      const updated = session.replaceStylesheet({ id, source: '.row .item { color: blue }' });
      expect(
        updated.module!.scopeSchema.exports.row!.targets.item!.selfClassName.split(' ')
      ).toHaveLength(1);
      expect(session.replaceStylesheet({ id, source }).module).toEqual(result.module);
    }
  );

  it.each(['development', 'production'] as const)(
    'shares the field mark while preserving path-specific declarations in %s',
    (namingMode) => {
      const session = createGssCompilerSession({ projectRoot: '/project', namingMode });
      const id = '/project/Form.gss';
      const source = `.field { color:red; padding-left:7px }
        .form .row .field { color:blue }
        .row .form .field { display:block }
        .field.active { opacity:.8 }
        .field ~ .label { opacity:.6 }
        .field:disabled ~ .label { opacity:.5 }
        @media (min-width:1px) { .form .row .field > .note { opacity:.4 } }
        .form .group .row .field { display:flex }`;
      const result = session.replaceStylesheet({ id, source });
      expect(result.diagnostics).toEqual([]);
      const { form, field, row } = result.module!.scopeSchema.exports;
      const deep = form!.targets.group!.targets.row!.targets.field!.selfClassName.split(' ');
      const reversed = row!.targets.form!.targets.field!.selfClassName.split(' ');
      const shallow = field!.selfClassName.split(' ');
      const { css, manifest } = session.finalize();
      for (const rule of manifest.rules.filter((r) => r.property === 'color')) {
        expect(shallow.includes(rule.className)).toBe(rule.value === 'red');
        expect(deep.includes(rule.className)).toBe(rule.value === 'blue');
      }
      expect(deep).toContain(manifest.rules.find((r) => r.property === 'padding-left')!.className);
      const fieldMark = manifest.rules.find((r) => r.value === '.8')!.className;
      const sources = [...css.matchAll(/\.([\w-]+)(?::disabled)? ([~>]) \./g)];
      expect(sources).toHaveLength(3);
      expect(sources.map((m) => m[1])).toEqual([fieldMark, fieldMark, fieldMark]);
      for (const path of [shallow, deep, reversed]) {
        expect(path).toContain(fieldMark);
      }
      expect(new Set(deep).size).toBe(deep.length);
      const next = session.replaceStylesheet({ id, source: '.form .row .field { color:blue }' });
      expect(Object.keys(next.module!.scopeSchema.exports)).toEqual(['form']);
      expect(session.replaceStylesheet({ id, source }).module).toEqual(result.module);
    }
  );

  it('orders overlapping scopes within the same fixed condition band', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const section = '@scope (section) { .card { color: blue } }';
    const panel = '@scope (.panel) { .card { color: red } }';
    const colors = (source: string) => {
      const update = session.replaceStylesheet({ id: '/project/Scope.gss', source });
      expect(update.diagnostics).toEqual([]);
      return session.finalize().manifest.rules.map((rule) => rule.value);
    };
    expect(colors(section + panel)).toEqual(['blue', 'red']);
    expect(colors(panel + section)).toEqual(['red', 'blue']);
    expect(colors(`@media all { ${section} } ${panel}`)).toEqual(['blue', 'red']);
    expect(colors(`@supports (display:grid) { ${section} ${panel} }`)).toEqual(['blue', 'red']);
    expect(colors(`@scope (body) { ${section} } ${panel}`)).toEqual(['blue', 'red']);
    expect(colors(`${panel} @container (width > 1px) { ${section} }`)).toEqual(['red', 'blue']);
    expect(colors(`@supports (display:grid) { ${section} } ${panel}`)).toEqual(['blue', 'red']);
  });

  it('isolates identical @scope class references per module and shares native roots', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    for (const id of ['/project/A.gss', '/project/B.gss']) {
      const result = session.replaceStylesheet({
        id,
        source:
          '@scope (.panel) { .card { color: blue } } @scope (section) { .card { color: red } }'
      });
      expect(result.module!.scopeSchema.exports.panel?.selfClassName).toBeTruthy();
    }
    const { css, manifest } = session.finalize();
    expect(css).not.toContain('.panel');
    expect(manifest.rules.filter((r) => r.value === 'blue')).toHaveLength(2);
    expect(manifest.rules.filter((r) => r.value === 'red')).toHaveLength(1);
    for (const rule of manifest.rules.filter((r) => r.value === 'blue')) {
      const panel = session.getScopeSchema('/project/' + rule.sources[0])!.exports.panel!;
      expect(css).toContain(`@scope (.${panel.selfClassName}) {\n  .${rule.className} {`);
    }
  });

  it('reports malformed @scope selectors without replacing the previous stylesheet', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/Scope.gss';
    session.replaceStylesheet({ id, source: '@scope (.panel) { .card { color: blue } }' });
    const previous = session.finalize();
    const source = '  @scope (.panel:) { .card { color: red } }';
    expect(session.replaceStylesheet({ id, source })).toMatchObject({
      committed: false,
      diagnostics: [
        { code: 'GSS1001', phase: 'parse', id, range: { start: 2, end: source.length } }
      ]
    });
    expect(session.finalize()).toEqual(previous);
  });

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
      assetReferences: [{ kind: 'asset', url: './bg.svg', identity: 'assets/bg.svg' }]
    });
    expect(result).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    const snapshot = session.finalize({ resolveAssetUrl: (id) => `/${id}` });
    expect(snapshot.css).toContain(':root {\n  --accent: #0f766e;\n}');
    expect(snapshot.css).toContain('*, *::before, *::after {\n  box-sizing: border-box;\n}');
    expect(snapshot.css).toContain(
      'body {\n  margin: 0;\n  background-image: url("/assets/bg.svg");\n}'
    );
    expect(snapshot.manifest.preservedRules).toHaveLength(3);
    expect(snapshot.manifest.rules).toHaveLength(1);
    expect(Object.keys(result.module!.scopeSchema.exports)).toEqual(['shell']);
  });

  it('orders local marker selectors between competing atoms without losing their origins', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const id = '/project/Local.gss';
    const first = '.a {color:blue}';
    const middle = ':where(.wrap) > :is(.a,.b) {color:red}';
    const last = '.b {color:blue}';
    const source = first + middle + last;
    const update = session.replaceStylesheet({ id, source });
    expect(update.diagnostics).toEqual([]);
    const { css, manifest } = session.finalize();
    expect(css.match(/color: \w+/g)).toEqual(['color: blue', 'color: red', 'color: blue']);
    expect(manifest.preservedRules).toEqual([
      { moduleId: 'Local.gss', range: { start: first.length, end: first.length + middle.length } }
    ]);
    expect(manifest.rules).toHaveLength(2);
    session.replaceStylesheet({ id, source: first + last });
    expect(session.finalize().manifest.rules).toHaveLength(1);
    session.replaceStylesheet({ id, source });
    expect(session.finalize().css).toBe(css);
  });

  it('keeps unrelated marker selectors out of the same-node logical and physical tie', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/Spacing.gss';
    const pair = '.a[x]{margin-left:1px}.a:global(.b){margin-inline-start:2px}';
    for (const extra of ['', ':where(.unrelated) .x{color:red}']) {
      session.replaceStylesheet({ id, source: pair + extra });
      expect(session.finalize().manifest.rules.map((r) => r.property)).toEqual([
        'margin-left',
        'margin-inline-start'
      ]);
    }
  });

  it('emits pure globals before local atoms without splitting a shared class at the global rule', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const id = '/project/Defaults.gss';
    const first = '.a { color: red }';
    const last = '.b { color: red }';
    const global = '[data-x] { color: blue }';
    session.replaceStylesheet({ id, source: first + last });
    const baseline = session.finalize().manifest.rules;
    expect(baseline).toHaveLength(1);
    const { className } = baseline[0]!;
    for (const source of [global + first + last, first + global + last, first + last + global]) {
      const result = session.replaceStylesheet({ id, source });
      expect(result.diagnostics).toEqual([]);
      const { a, b } = result.module!.scopeSchema.exports;
      expect([a!.selfClassName, b!.selfClassName]).toEqual([className, className]);
      const { css, manifest } = session.finalize();
      expect(manifest.rules).toHaveLength(1);
      expect(manifest.rules[0]!.origins).toHaveLength(2);
      expect(css.indexOf('[data-x]')).toBeGreaterThanOrEqual(0);
      expect(css.indexOf(`.${className}`)).toBeGreaterThan(css.indexOf('[data-x]'));
    }
  });

  it('atomizes bare-tag descendants without :global() and deduplicates them across files', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const card = session.replaceStylesheet({
      id: '/project/Card.gss',
      source:
        '.card p { margin: 0; line-height: 1.6; } .card > ul > li:first-child { font-weight: 700; }'
    });
    const article = session.replaceStylesheet({
      id: '/project/Article.gss',
      source:
        '.article p { margin: 0; line-height: 1.6; } .article > ul > li:first-child { font-weight: 700; }'
    });
    expect(card.committed && article.committed).toBe(true);
    expect(card.diagnostics).toEqual([]);
    expect(article.diagnostics).toEqual([]);
    const a = card.module!.scopeSchema.exports.card!.selfClassName;
    const b = article.module!.scopeSchema.exports.article!.selfClassName;
    expect(a).not.toBe(b);
    expect(a).toMatch(/^\S+$/);
    expect(b).toMatch(/^\S+$/);
    const snapshot = session.finalize();
    expect(snapshot.manifest.rules).toHaveLength(3);
    for (const rule of snapshot.manifest.rules) {
      expect(rule.sources).toEqual(['Article.gss', 'Card.gss']);
      expect(rule.origins).toHaveLength(2);
      const suffix = rule.property === 'font-weight' ? '> ul > li:first-child' : 'p';
      expect(rule.selector).toBe(`.${b} ${suffix}, .${a} ${suffix}`);
    }
    session.invalidate('/project/Article.gss');
    expect(session.finalize().css).not.toContain(`.${b}`);
    expect(session.finalize().css).toContain(`.${a} p`);
  });

  it('uses one content marker for heading lists, local relations and nested exports', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const headings = Array.from({ length: 6 }, (_, i) => `.content h${i + 1}`);
    const result = session.replaceStylesheet({
      id: '/project/Content.gss',
      source: `
      ${headings.join(',')} { color:red; font-weight:bold; line-height:1.5 }
      .content .tabs li + li {margin-top:0}
      .content.is-small {font-size:12px}
      .media .content:not(:last-child) {margin-bottom:1em}
    `
    });
    const { content, media } = result.module!.scopeSchema.exports;
    const mark = content!.selfClassName;
    expect(mark).toMatch(/^\S+$/);
    const { manifest } = session.finalize();
    const headingRules = manifest.rules.filter((r) => r.selector.startsWith(`.${mark} h`));
    expect(headingRules).toHaveLength(18);
    expect(media!.targets.content!.selfClassName.split(' ').sort()).toEqual(
      [mark, manifest.rules.find((r) => r.property === 'margin-bottom')!.className].sort()
    );
  });

  it('distributes nested selector lists cleanly without GSS1101 errors', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/Nested.gss',
      source: '.card, .panel { padding: 12px; & .title, & .subtitle { color: navy; } }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const exports = result.module!.scopeSchema.exports;
    expect(exports.card!.targets.title!.selfClassName).toBe(
      exports.panel!.targets.title!.selfClassName
    );
    expect(exports.card!.targets.title!.selfClassName).toBe(
      exports.card!.targets.subtitle!.selfClassName
    );
  });

  it('keeps decimal arguments distinct from local classes in atomic and preserved selectors', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const result = session.replaceStylesheet({
      id: '/project/Arguments.gss',
      source: String.raw`.card:future(1.5, .5px, .5%, .\35, .child) {color:red}
        .box > div:future(3.14) .label {color:blue}
        .root > div .item::\76 iew-transition-old(*.transition) {opacity:0}
        :is(.card, .card%) {display:block}`
    });
    const scopes = result.module!.scopeSchema.exports;
    expect(Object.keys(scopes).sort()).toEqual([
      '5',
      'box',
      'card',
      'child',
      'item',
      'label',
      'root'
    ]);
    const { css } = session.finalize();
    expect(css).toContain(
      `:future(1.5, .5px, .5%, .${scopes['5']!.selfClassName}, .${scopes.child!.selfClassName})`
    );
    expect(css).toContain('div:future(3.14)');
    expect(css).toContain(String.raw`::\76 iew-transition-old(*.transition)`);
    expect(css).toContain('.card%)');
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
      source:
        '.btn:hover { color: red; } .btn:focus { color: blue; } .btn:hover::before { content: "h"; } .btn:focus::before { content: "f"; }'
    });
    expect(
      forward
        .finalize()
        .manifest.rules.filter((r) => r.property === 'color')
        .map((r) => r.value)
    ).toEqual(['red', 'blue']);
    expect(
      forward
        .finalize()
        .manifest.rules.filter((r) => r.property === 'content')
        .map((r) => r.value)
    ).toEqual(['"h"', '"f"']);

    const reverse = createGssCompilerSession({ projectRoot: '/project' });
    reverse.replaceStylesheet({
      id: '/project/A.gss',
      source:
        '.btn:focus { color: blue; } .btn:hover { color: red; } .btn:focus::before { content: "f"; } .btn:hover::before { content: "h"; }'
    });
    expect(
      reverse
        .finalize()
        .manifest.rules.filter((r) => r.property === 'color')
        .map((r) => r.value)
    ).toEqual(['blue', 'red']);
    expect(
      reverse
        .finalize()
        .manifest.rules.filter((r) => r.property === 'content')
        .map((r) => r.value)
    ).toEqual(['"f"', '"h"']);
  });

  it.each(['media', 'container'])(
    'keeps @%s breakpoints stable when an unrelated compound query is registered first',
    (kind) => {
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
        for (const mod of modules) {
          expect(session.replaceStylesheet(mod).committed).toBe(true);
        }
        return session.finalize();
      };
      const forward = compile([card, other]);
      const reverse = compile([other, card]);
      const colors = reverse.manifest.rules
        .filter((r) => r.property === 'color')
        .map((r) => r.value);
      expect(colors).toEqual(['red', 'blue']);
      expect(reverse.css).toBe(forward.css);
    }
  );

  it('keeps the authored winner for competing min and max widths without configuration', () => {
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
      '960px',
      '600px',
      '720px'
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
      '100%',
      '900px',
      '700px'
    ]);
  });
});

describe('module-local conditional order', () => {
  const id = '/project/Media.gss';
  const a = '@media (min-width:640px){.early{color:red}}';
  const b = '@media (min-width:1024px){.middle{color:blue}}';
  const c = a.replace('early', 'late');
  const compile = (source: string, media: string[] = []) => {
    const session = createGssCompilerSession({ projectRoot: '/project', conditions: { media } });
    expect(session.replaceStylesheet({ id, source })).toMatchObject({
      committed: true,
      diagnostics: []
    });
    return session;
  };
  const colors = (session: ReturnType<typeof compile>) =>
    session
      .finalize()
      .manifest.rules.filter((r) => r.property === 'color')
      .map((r) => r.value);

  it('shares three versions for opposite and interleaved orders and converges after edits', () => {
    const session = compile(a + b + c);
    const names = session.getScopeSchema(id)!.exports;
    expect(names.early!.selfClassName).not.toBe(names.late!.selfClassName);
    expect(colors(session)).toEqual(['red', 'blue', 'red']);
    const inputs = [a, b, a + b, b + a, b + c].map((source, i) => ({
      id: `/project/${i}.gss`,
      source
    }));
    for (const input of inputs) {
      expect(session.replaceStylesheet(input).committed).toBe(true);
    }
    expect(colors(session)).toEqual(['red', 'blue', 'red']);
    expect(session.finalize().manifest.rules.map((r) => r.origins.length)).toEqual([3, 5, 3]);
    const full = session.finalize().css;
    session.invalidate(id);
    expect(session.finalize().css).toBe(full);
    expect(
      session.replaceStylesheet({ id, source: a + b.replace('color:blue', 'opacity:.5') + c })
        .committed
    ).toBe(true);
    const edited = session.getScopeSchema(id)!.exports;
    expect(edited.early!.selfClassName).toBe(edited.late!.selfClassName);
    expect(session.replaceStylesheet({ id, source: a + b + c }).committed).toBe(true);
    const fresh = compile(a + b + c);
    for (const input of inputs.reverse()) {
      expect(fresh.replaceStylesheet(input).committed).toBe(true);
    }
    expect(session.finalize().css).toBe(full);
    expect(session.finalize().manifest).toEqual(fresh.finalize().manifest);
    expect(session.getScopeSchema(id)).toEqual(fresh.getScopeSchema(id));
  });

  it.each([
    [b + '.early{color:red}'],
    ['@media (future-test: yes){.early{color:blue}}' + a],
    ['@media screen{' + b + a + '}'],
    ['@supports (display:grid){' + b + a + '}'],
    [b.replace('.middle', '.early') + a],
    [b.replace('blue', 'blue!important') + a.replace('red', 'red!important')]
  ])('preserves coactive ties across %s', (source) => {
    expect(colors(compile(source))).toEqual(['blue', 'red']);
  });

  it.each(['@supports (display:grid)', '@container (width > 1px)', '@media all'])(
    'splits only competing repeated atoms under %s',
    (condition) => {
      const outer = (name: string) => `${condition}{.${name}{color:red}}`;
      const session = compile(outer('early') + '.middle{color:blue}' + outer('late'));
      const names = session.getScopeSchema(id)!.exports;
      expect(names.early!.selfClassName).not.toBe(names.late!.selfClassName);
      expect(colors(session)).toEqual(['red', 'blue', 'red']);
      expect(session.finalize().css.split(condition)).toHaveLength(3);
      const independent = compile(outer('early') + '.middle{opacity:.5}' + outer('late'));
      expect(colors(independent)).toEqual(['red']);
    }
  );

  it.each([
    ['@supports (display:grid)', '@supports (display:flex)'],
    ['@container (min-width:800px)', '@container (min-width:400px)'],
    ['@supports (display:grid)', '@container (min-width:400px)'],
    ['@supports (display:grid)', '@media all'],
    ['@container page (min-width:1000px)', '@container tile (max-width:500px)']
  ])('preserves both orders of %s and %s', (left, right) => {
    const first = `${left}{.early{color:red}}`;
    const second = `${right}{.middle{color:blue}}`;
    expect(colors(compile(first + second))).toEqual(['red', 'blue']);
    expect(colors(compile(second + first))).toEqual(['blue', 'red']);
  });

  it.each(['container', 'supports'] as const)('keeps explicit %s order', (kind) => {
    const queries =
      kind === 'container'
        ? ['(width > 1px)', '(width > 2px)']
        : ['(display:grid)', '(display:flex)'];
    const session = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { [kind]: queries }
    });
    const source = `@${kind} ${queries[1]}{.a{color:blue}} @${kind} ${queries[0]}{.a{color:red}}`;
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    expect(colors(session)).toEqual(['red', 'blue']);
  });

  it('shares across disjoint conditions even when a later base write connects both', () => {
    const middle = b.replace('min-width:1024px', 'max-width:500px');
    const session = compile(a + middle + c + '.last{color:green}');
    const names = session.getScopeSchema(id)!.exports;
    expect(names.early!.selfClassName).toBe(names.late!.selfClassName);
    expect(colors(session)).toEqual(['blue', 'red', 'green']);
    // 16px per em is an ordering estimate, not a proof of exclusion.
    const relative = compile(a + middle.replace('500px', '32em') + c);
    expect(relative.getScopeSchema(id)!.exports.early!.selfClassName).not.toBe(
      relative.getScopeSchema(id)!.exports.late!.selfClassName
    );
  });

  it('keeps explicit media ordering and uses breakpoint order for disjoint writes', () => {
    expect(colors(compile(b + a, ['(min-width:640px)', '(min-width:1024px)']))).toEqual([
      'red',
      'blue'
    ]);
    expect(colors(compile(b + a.replace('min-width', 'max-width')))).toEqual(['red', 'blue']);
    expect(colors(compile(b + a.replace('min-width:640', 'max-width:1024')))).toEqual([
      'blue',
      'red'
    ]);
  });

  it('propagates slots across a shorthand and a longhand', () => {
    const source =
      b.replace('color:blue', 'margin-left:3px') +
      a.replace('color:red', 'margin:var(--gap)') +
      b.replace('color:blue', 'margin-left:4px').replace('middle', 'last');
    expect(
      compile(source)
        .finalize()
        .manifest.rules.map((r) => r.value)
    ).toEqual(['3px', 'var(--gap)', '4px']);
  });
});

it('keeps query runs separated by competing writes and layer or scope boundaries', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const compile = (source: string) => {
    const result = session.replaceStylesheet({ id: '/project/Blocks.gss', source });
    expect(result.diagnostics).toEqual([]);
    return session.finalize().css;
  };
  const left = '@media (min-width:640px){.a{margin-left:7px}}';
  const right = '@media (min-width:640px){.c{margin-right:7px}}';
  const middle = '@media (min-width:900px){.b{margin:2px}}';
  const css = compile(left + middle + right);
  expect(css.match(/@media/g)).toHaveLength(3);
  expect(css).toMatch(/margin-left: 7px;[\s\S]*margin: 2px;[\s\S]*margin-right: 7px;/);
  expect(
    compile(left + middle.replace('margin:2px', 'color:red') + right).match(/@media/g)
  ).toHaveLength(2);
  for (const [wrapper, other] of [
    ['@layer', '@layer'],
    ['@layer a', '@layer b'],
    ['@scope (.a)', '@scope (.b)']
  ] as const) {
    const pair = compile(`${wrapper}{${left}${right}}${other}{${left}${right}}`);
    expect(pair.match(/@media/g), wrapper).toHaveLength(2);
  }
});

it('keeps comments in custom properties and @container style() queries without conflating distinct rules', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const compile = (source: string) => {
    const result = session.replaceStylesheet({ id: '/project/StyleQuery.gss', source });
    expect(result.diagnostics).toEqual([]);
    return { exports: result.module!.scopeSchema.exports, snapshot: session.finalize() };
  };

  const forward = compile(
    '.a{--v:2px /*sp*/ 5px;}@container style(--v: 2px  5px){.b{opacity:.25}}'
  );
  expect(forward.snapshot.css).toContain('--v: 2px /*sp*/ 5px;');
  expect(forward.snapshot.css).toContain('@container style(--v: 2px  5px) {');

  const reverse = compile(
    '.a{--v:2px  5px;}@container style(--v: 2px /*sp*/ 5px){.b{opacity:.25}}'
  );
  expect(reverse.snapshot.css).toContain('--v: 2px  5px;');
  expect(reverse.snapshot.css).toContain('@container style(--v: 2px /*sp*/ 5px) {');

  const nested = compile(
    '.a{--v:2px /*sp*/ 5px;}.b{@container style(--v: 2px /*sp*/ 5px){opacity:.25}}'
  );
  expect(nested.snapshot.css).toContain('--v: 2px /*sp*/ 5px;');
  expect(nested.snapshot.css).toContain('@container style(--v: 2px /*sp*/ 5px) {');

  const distinct = compile(
    '@container style(--v: 2px /*sp*/ 5px){.a{opacity:.25}}' +
      '@container style(--v: 2px  5px){.b{opacity:.25}}' +
      '@container style(--v: 2px /*other*/ 5px){.c{opacity:.25}}' +
      '.d{--v:2px /*sp*/ 5px}.e{--v:2px  5px}.f{--v:2px /*other*/ 5px}' +
      '.g{--v:2px /*tail*/}.h{--v:2px}'
  );
  const { a, b, c, d, e, f, g, h } = distinct.exports;
  expect(new Set([a, b, c].map((node) => node!.selfClassName)).size).toBe(3);
  expect(new Set([d, e, f].map((node) => node!.selfClassName)).size).toBe(3);
  expect(g!.selfClassName).toBe(h!.selfClassName);
  expect(distinct.snapshot.manifest.rules).toHaveLength(7);

  const normalized = compile(
    '.a{margin:2px /*sp*/ 5px}' +
      '@container (min-width: 10px /*note*/){.b{opacity:.5}}' +
      '@media (min-width: 10px /*note*/){.c{opacity:.5}}' +
      '@supports (display: grid /*note*/){.d{opacity:.5}}'
  );
  expect(normalized.snapshot.css).toContain('margin: 2px  5px;');
  expect(normalized.snapshot.css).toContain('@container (min-width: 10px ) {');
  expect(normalized.snapshot.css).toContain('@media (min-width: 10px ) {');
  expect(normalized.snapshot.css).toContain('@supports (display: grid ) {');

  const escaped = compile(
    '@container (width > 4p\\78\t/*external*/) and style(--v:2px /*sp*/ 5px){.a{opacity:.25}}' +
      '@container (width > 4p\\78\t) and style(--v:2px /*sp*/ 5px){.b{opacity:.25}}'
  );
  expect(escaped.exports.a!.selfClassName).toBe(escaped.exports.b!.selfClassName);

  const resourceQuery = (comment: string) =>
    `@container style(--v:2px ${comment} 5px){@keyframes example{from{background-image:url("./x.png")}to{opacity:1}}}`;
  const resourceSource = ['/*sp*/', '', '/*other*/'].map(resourceQuery).join('');
  for (const compatibilityTargetStages of [undefined, [{ chrome: '145' }]]) {
    const resourceSession = createGssCompilerSession({
      projectRoot: '/project',
      ...(compatibilityTargetStages ? { compatibilityTargetStages } : {})
    });
    const bound = resourceSession.replaceStylesheet({
      id: '/project/StyleResource.gss',
      source: resourceSource,
      assetReferences: [{ kind: 'asset', url: './x.png', identity: 'x' }]
    });
    expect(bound.diagnostics).toEqual([]);
    const resourceSnapshot = resourceSession.finalize({ resolveAssetUrl: (id) => `/${id}` });
    expect(resourceSnapshot.manifest.resources).toHaveLength(3);
    expect(resourceSnapshot.css).toContain('@container style(--v:2px /*sp*/ 5px) {');
    expect(resourceSnapshot.css).toContain('@container style(--v:2px  5px) {');
    expect(resourceSnapshot.css).toContain('@container style(--v:2px /*other*/ 5px) {');
    expect(resourceSnapshot.css.match(/url\("\/x"\)/g)).toHaveLength(3);
  }

  const propComment = compile(
    '@property --iv { syntax: "*"; inherits: true; INITIAL-VALUE: /*lead*/ 2px /*sp*/ 5px /*tail*/; }' +
      String.raw`@property --esc-head { syntax: "*"; inherits: true; \69nitial-value: 2px /*sp*/ 5px; }` +
      String.raw`@property --esc-mid { syntax: "*"; inherits: true; initial-\76 alue: 2px /*sp*/ 5px; }` +
      '@property --hack { syntax: "*"; inherits: false; _initial-value: 2px /*sp*/ 5px; }' +
      '@property --plain { syntax: "*"; inherits: false; initial-value: 2px /*tail*/; }' +
      '@container style(--iv: 2px /*sp*/ 5px){.a{opacity:.25}}'
  );
  expect(propComment.snapshot.css).toContain('initial-value: 2px /*sp*/ 5px;');
  expect(propComment.snapshot.css).toContain(String.raw`\69nitial-value: 2px /*sp*/ 5px;`);
  expect(propComment.snapshot.css).toContain(String.raw`initial-\76 alue: 2px /*sp*/ 5px;`);
  expect(propComment.snapshot.css).toContain('_initial-value: 2px  5px;');
  expect(propComment.snapshot.css).toContain('initial-value: 2px;');
  expect(propComment.snapshot.css).toContain('@container style(--iv: 2px /*sp*/ 5px) {');
});

it('deduplicates @property registrations only when initial-value comments agree', () => {
  for (const compatibilityTargetStages of [undefined, [{ chrome: '120' }]]) {
    for (const withAsset of [false, true]) {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        ...(compatibilityTargetStages ? { compatibilityTargetStages } : {})
      });
      const register = (file: string, value: string) => {
        const url = `./${file}.png`;
        const asset = withAsset ? ` url("${url}")` : '';
        return session.replaceStylesheet({
          id: `/project/${file}.gss`,
          source: `@property --iv { syntax: "*"; inherits: true; initial-value: ${value}${asset}; }`,
          ...(withAsset ? { assetReferences: [{ kind: 'asset', url, identity: 'x' }] } : {})
        });
      };
      expect(register('A', '2px /*sp*/ 5px').committed).toBe(true);
      expect(register('B', '2px /*sp*/ 5px').committed).toBe(true);
      const { manifest, css } = session.finalize({ resolveAssetUrl: (id) => `/${id}` });
      expect(manifest.resources).toHaveLength(1);
      expect(css).toContain(`initial-value: 2px /*sp*/ 5px${withAsset ? ' url("/x")' : ''};`);
      for (const conflicting of ['2px  5px', '2px /*other*/ 5px']) {
        const rejected = register('C', conflicting);
        expect(rejected.committed).toBe(false);
        expect(rejected.diagnostics).toMatchObject([{ code: 'GSS1301' }]);
      }
    }
  }
});
