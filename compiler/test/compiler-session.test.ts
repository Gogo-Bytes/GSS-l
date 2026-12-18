import { describe, expect, it } from 'vitest';
import {
  createIdentityViewSession as createGssCompilerSession,
  matchingSelector
} from './identity-view-session.js';

const deepRedClass =
  'gss-a--layer_unlayered--condition_base--state_self--weight_2--property_color--value_red--importance_normal';
const colorRedClass =
  'gss-a--layer_unlayered--condition_base--state_self--property_color--value_red--importance_normal';
const colorBlueClass =
  'gss-a--layer_unlayered--condition_base--state_self--property_color--value_blue--importance_normal';
const colorGreenClass =
  'gss-a--layer_unlayered--condition_base--state_self--property_color--value_green--importance_normal';
const hoverColorRedClass =
  'gss-a--layer_unlayered--condition_base--state_hover--property_color--value_red--importance_normal';
const displayBlockClass =
  'gss-a--layer_unlayered--condition_base--state_self--property_display--value_block--importance_normal';
const displayInlineBlockClass =
  'gss-a--layer_unlayered--condition_base--state_self--property_display--value_inline_2d_block--importance_normal';
const tripleBlueClass =
  'gss-a--layer_unlayered--condition_base--state_self--weight_3--property_color--value_blue--importance_normal';
const tripleFontSize16Class =
  'gss-a--layer_unlayered--condition_base--state_self--weight_3--property_font_2d_size--value_16px--importance_normal';

describe('GssCompilerSession', () => {
  it('replaces one stylesheet and finalizes one readable pure atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '.button { color: red; }'
    });

    expect(replacement).toMatchObject({
      id: '/project/src/button.gss',
      committed: true,
      generation: 1,
      diagnostics: [],
      module: {
        scopeSchema: {
          moduleId: 'src/button.gss',
          exports: {
            button: {
              selfClassName: colorRedClass,
              targets: {}
            }
          }
        },
        moduleCode: `const button = { $class: "${colorRedClass}" };\nexport default { button };\n`
      }
    });

    expect(compiler.finalize()).toMatchObject({
      generation: 1,
      css: `.${colorRedClass} {\n  color: red;\n}`
    });
  });

  it.each([
    ['.box { grid-gap: 2px; gap: 1px; }', 'gap: 1px;', 'grid-gap: 2px;'],
    ['.box { gap: 1px; grid-gap: 2px; }', 'grid-gap: 2px;', 'gap: 1px;'],
    ['.box { row-gap: 1px; grid-row-gap: 2px; }', 'grid-row-gap: 2px;', 'row-gap: 1px;'],
    [
      '.box { grid-column-gap: 2px; column-gap: 1px; }',
      'column-gap: 1px;',
      'grid-column-gap: 2px;'
    ],
    [
      '.box { word-wrap: anywhere; overflow-wrap: break-word; }',
      'overflow-wrap: break-word;',
      'word-wrap: anywhere;'
    ],
    [
      '.box { overflow-wrap: break-word; word-wrap: anywhere; }',
      'word-wrap: anywhere;',
      'overflow-wrap: break-word;'
    ],
    [
      '.box { word-wrap: anywhere !important; overflow-wrap: break-word; }',
      'word-wrap: anywhere !important;',
      'overflow-wrap: break-word;'
    ]
  ])('resolves registered legacy aliases before emission: %s', (source, winner, loser) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({ id: '/project/gap.gss', source });
    expect(result.committed).toBe(true);
    const css = compiler.finalize().css;
    expect(css).toContain(`\n  ${winner}\n`);
    expect(css).not.toContain(`\n  ${loser}\n`);
  });

  it('renders hyphenated root scopes as valid JavaScript object keys', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '.button-primary { color: red; }'
    });

    expect(replacement.module?.moduleCode).toMatch(
      /^const __gss_scope_0 = \{ \$class: "[^"]+" \};\nexport default \{ "button-primary": __gss_scope_0 \};\n$/
    );
  });

  it('emits valid and collision-free JavaScript for reserved and generated-looking scope names', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/keys.gss',
      source: '.__gss_scope_2 { color: red; } .default { color: blue; } .z-bad { color: green; }'
    });

    expect(result.committed).toBe(true);
    const code = result.module!.moduleCode;
    const styles = new Function(`${code.replace('export default', 'return')}`)() as Record<
      string,
      { $class: string }
    >;
    expect(Object.keys(styles).sort()).toEqual(['__gss_scope_2', 'default', 'z-bad']);
    expect(new Set(Object.values(styles).map(({ $class }) => $class)).size).toBe(3);
  });

  it('preserves prototype-named root and nested scopes as own exported properties', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/keys.gss',
      source:
        '.__proto__ { color: red; } .constructor { color: blue; } ' +
        '.card { width: 1px; } .card .__proto__ { color: green; }'
    });
    expect(result.committed).toBe(true);
    const schema = result.module!.scopeSchema.exports;
    expect(Object.hasOwn(schema, '__proto__')).toBe(true);
    expect(Object.hasOwn(schema, 'constructor')).toBe(true);
    expect(Object.hasOwn(schema.card!.targets, '__proto__')).toBe(true);

    const code = result.module!.moduleCode;
    const styles = new Function(code.replace('export default', 'return'))() as Record<
      string,
      {
        $class: string;
        __proto__: { $class: string };
      }
    >;
    expect(Object.hasOwn(styles, '__proto__')).toBe(true);
    expect(Object.hasOwn(styles, 'constructor')).toBe(true);
    expect(Object.hasOwn(styles.card!, '__proto__')).toBe(true);
    expect(styles.__proto__!.$class).toBe(schema.__proto__!.selfClassName);
    expect(styles.card!.__proto__!.$class).toBe(schema.card!.targets.__proto__!.selfClassName);
    expect(compiler.finalize().css).toContain('color: green;');
  });

  it.each([
    '.card .\\$class { color: green; }',
    '.card .\\24 class .title { future-paint: green; }'
  ])('compiles escaped $class scope names cleanly in V2 zero-runtime mode: %s', (rule) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/Card.gss';
    const result = session.replaceStylesheet({ id, source: '.card { color: red; }\n' + rule });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
  });

  it('keeps the last good contribution, replaces it, and invalidates it by Module id', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/src/button.gss';

    expect(compiler.replaceStylesheet({ id, source: '.button { color: red; }' }).generation).toBe(
      1
    );
    expect(
      compiler.replaceStylesheet({
        id,
        source: '.button { broken }'
      })
    ).toMatchObject({ committed: false, generation: 1 });
    expect(compiler.finalize().css).toContain(`.${colorRedClass}`);

    expect(compiler.replaceStylesheet({ id, source: '.button { color: blue; }' })).toMatchObject({
      committed: true,
      generation: 2
    });
    expect(compiler.finalize().css).toBe(`.${colorBlueClass} {\n  color: blue;\n}`);

    expect(compiler.invalidate(id)).toEqual({ id, changed: true, generation: 3 });
    expect(compiler.finalize()).toMatchObject({
      generation: 3,
      css: '',
      report: { modules: 0, rules: 0 }
    });
  });

  it('returns a structured diagnostic for malformed selector syntax', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/broken.gss',
      source: '.button:is( { color: red; }'
    });

    expect(replacement).toMatchObject({
      committed: false,
      generation: 0,
      diagnostics: [
        {
          code: 'GSS1001',
          severity: 'error',
          phase: 'parse'
        }
      ]
    });
  });

  it('orders a non-adjacent sequence crossing all:unset via order slots cleanly without GSS1204', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '.button { color: red; all: unset; color: blue; }'
    });

    expect(replacement).toMatchObject({
      committed: true,
      generation: 1,
      diagnostics: []
    });
    expect(compiler.finalize().manifest.rules.map((r) => [r.property, r.value])).toEqual([
      ['color', 'red'],
      ['all', 'unset'],
      ['color', 'blue']
    ]);
  });

  it('reuses one semantic atom across Modules and retains every source', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    compiler.replaceStylesheet({
      id: '/project/src/a.gss',
      source: '.a { color: red; }'
    });
    compiler.replaceStylesheet({
      id: '/project/src/b.gss',
      source: '.b { color: red; }'
    });

    expect(compiler.finalize()).toMatchObject({
      generation: 2,
      report: { modules: 2, rules: 1 },
      manifest: {
        modules: ['src/a.gss', 'src/b.gss'],
        rules: [
          {
            className: colorRedClass,
            property: 'color',
            value: 'red',
            important: false,
            sources: ['src/a.gss', 'src/b.gss']
          }
        ]
      }
    });
  });

  it.each([
    [':not([aria-disabled="true"])', ':not([aria-disabled="true"])'],
    [':is([data-size="small"], :hover)', ':is(:hover,[data-size="small"])']
  ])('plans the functional attribute condition %s', (authoredCondition, normalizedCondition) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: `.control${authoredCondition} { color: red; }`
    });

    expect(replacement.diagnostics).toEqual([]);
    const className = replacement.module?.scopeSchema.exports.control?.selfClassName;
    expect(compiler.finalize().css).toBe(`.${className}${normalizedCondition} {\n  color: red;\n}`);
  });

  it('rejects conflicting @font-face definitions for one selection signature', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    compiler.replaceStylesheet({
      id: '/project/src/a.gss',
      source: `@font-face {
        font-family: "Inter";
        src: url("./a.woff2");
        font-weight: 400;
      }`
    });
    const replacement = compiler.replaceStylesheet({
      id: '/project/src/b.gss',
      source: `@font-face {
        font-family: "Inter";
        src: url("./b.woff2");
        font-weight: 400;
      }`
    });

    expect(replacement).toMatchObject({
      committed: false,
      generation: 1,
      diagnostics: [
        {
          code: 'GSS1301',
          reason: 'conflicting-global-resource'
        }
      ]
    });
    expect(compiler.finalize().css).toContain('./a.woff2');
    expect(compiler.finalize().css).not.toContain('./b.woff2');
  });

  it('uses the final repeated font descriptor for conflicts and retains all declarations in CSS', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replace = (weights: string) =>
      compiler.replaceStylesheet({
        id: '/project/fonts.gss',
        source: `@font-face { font-family: Probe; ${weights} src: local("Courier New"); }
        @font-face { font-family: Probe; font-weight: 700; src: local("Arial Bold"); }`
      });
    expect(replace('font-weight: 400;').committed).toBe(true);
    const control = compiler
      .finalize()
      .manifest.resources.map((resource) => resource.name)
      .sort();
    expect(replace('font-weight: 700; font-weight: 400;').committed).toBe(true);
    const snapshot = compiler.finalize();
    expect(snapshot.manifest.resources.map((resource) => resource.name).sort()).toEqual(control);
    expect(snapshot.css).toContain('font-weight: 700;\n  font-weight: 400;');
    expect(replace('font-weight: 400; font-weight: 700;')).toMatchObject({
      committed: false,
      diagnostics: [{ code: 'GSS1301' }]
    });
    expect(compiler.finalize().css).toBe(snapshot.css);
  });

  it.each([
    ['a', 'b'],
    ['b', 'a']
  ])('orders shared fonts by their latest source when registering %s then %s', (first, second) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const broad =
      '@font-face { font-family: Probe; src: local("Courier New"); unicode-range: U+0000-007F; }';
    const narrow = '@font-face { font-family: Probe; src: local("Arial"); unicode-range: U+0069; }';
    const replace = (name: string, source: string) =>
      expect(session.replaceStylesheet({ id: `/project/${name}.gss`, source }).committed).toBe(
        true
      );
    const fonts = () =>
      [...session.finalize().css.matchAll(/src: local\("([^"]+)"\)/g)].map((match) => match[1]);

    for (const name of [first, second]) {
      replace(name, name === 'a' ? broad + narrow : narrow + broad);
    }
    expect(fonts()).toEqual(['Arial', 'Courier New']);
    replace('b', broad + narrow);
    expect(fonts()).toEqual(['Courier New', 'Arial']);
    replace('b', broad + narrow + broad);
    expect(fonts()).toEqual(['Arial', 'Courier New']);
    session.invalidate('/project/b.gss');
    expect(fonts()).toEqual(['Courier New', 'Arial']);
  });

  it('emits @font-face intact and reports its URL dependencies', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/typography.gss',
      source: `
        @font-face {
          font-family: "Inter";
          src: url("./inter.woff2") format("woff2"), url('./inter.woff') format('woff');
          font-style: normal;
          font-weight: 400;
        }
        .text { font-family: "Inter"; }
      `
    });

    expect(replacement).toMatchObject({
      committed: true,
      diagnostics: [],
      module: {
        dependencies: ['./inter.woff2', './inter.woff']
      }
    });
    expect(compiler.finalize().css).toContain(
      `@font-face {\n` +
        `  font-family: "Inter";\n` +
        `  src: url("./inter.woff2") format("woff2"), url('./inter.woff') format('woff');\n` +
        `  font-style: normal;\n` +
        `  font-weight: 400;\n}`
    );
  });

  it('leaves quoted and escaped animation names, external names and function arguments intact', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/motion.gss',
      source: String.raw`
      @keyframes ease { to { opacity: 1 } }
      @keyframes pulse { to { opacity: 1 } }
      .names { animation-name: "\65 ase", \70 ulse, "external", var(--names, "pulse"); }
      .motion { animation: 1s 'ease', 2s \70 ulse, var(--motion, 1s pulse); }
    `
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const css = session.finalize().css;
    expect(css).toContain(
      String.raw`animation-name: "\65 ase", \70 ulse, "external", var(--names, "pulse");`
    );
    expect(css).toContain(String.raw`animation: 1s 'ease', 2s \70 ulse, var(--motion, 1s pulse);`);
  });

  it('preserves static names in a shorthand list alongside var()', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/motion.gss',
      source: `
        @keyframes fade { to { opacity: 1; } }
        @keyframes spin { to { transform: rotate(1turn); } }
        .motion {
          animation: 1s ease fade, 2s linear spin, 3s external, var(--animation);
        }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    expect(compiler.finalize().css).toContain(
      'animation: 1s ease fade, 2s linear spin, 3s external, var(--animation);'
    );
  });

  it.each([
    ['ease', 'ease 2s'],
    ['ease', String.raw`\65 ase 2s`],
    ['ease', 'var(--animation), ease 2s'],
    ['EASE', 'EASE 2s'],
    ['linear', '1s linear'],
    ['auto', 'auto 2s'],
    ['--spin', '--spin 2s'],
    ['infinite', '1s infinite'],
    ['alternate', '1s alternate'],
    ['both', '1s both'],
    ['paused', '1s paused']
  ])('leaves the role of %s in animation shorthand to CSS', (name, shorthand) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const source = `@keyframes ${name} { to { opacity: 1; } } .motion { animation: ${shorthand}; }`;
    expect(compiler.replaceStylesheet({ id: '/project/motion.gss', source })).toMatchObject({
      committed: true,
      diagnostics: []
    });
    const { css } = compiler.finalize();
    expect(css).toContain(`@keyframes ${name} {`);
    expect(css).toContain(`animation: ${shorthand};`);
  });

  it.each(['淡入', '🎞', 'e\u0301', 'fade\ufeff'])(
    'keeps literal non-ASCII keyframe name %j distinct from fade',
    (name) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const source = `@keyframes fade{to{opacity:1}}@keyframes ${name}{to{opacity:.4}}.card{animation-name:${name}}`;
      expect(compiler.replaceStylesheet({ id: '/project/Card.gss', source }).committed).toBe(true);
      const { css, manifest } = compiler.finalize();
      expect(manifest.resources.map((r) => r.name).sort()).toEqual(['fade', name].sort());
      expect(css).toContain(`@keyframes ${name} {`);
      expect(css).toContain(`animation-name: ${name};`);
    }
  );

  it.each(['"淡入"', '淡 入'])(
    'passes non-custom-ident @keyframes prelude %s through as global rule without blocking',
    (name) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const id = '/project/src/motion.gss';
      expect(
        compiler.replaceStylesheet({
          id,
          source: `@keyframes ${name} { to { opacity: 1; } } .motion { animation-name: ${name}; }`
        })
      ).toMatchObject({ committed: true, diagnostics: [] });
    }
  );

  it('preserves a keyword-like name in animation-name alongside shorthand and var()', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/src/motion.gss';
    expect(
      compiler.replaceStylesheet({
        id,
        source:
          '@keyframes ease { to { opacity: 1; } } .motion { animation-name: ease; } .dynamic { animation: var(--animation); }'
      })
    ).toMatchObject({ committed: true, diagnostics: [] });
    expect(
      compiler.replaceStylesheet({
        id: '/project/src/other.gss',
        source: '.other { animation: ease 2s; }'
      })
    ).toMatchObject({ committed: true, diagnostics: [] });
    const css = compiler.finalize().css;
    expect(css).toContain('animation-name: ease;');
    expect(css).toContain('animation: var(--animation);');
    expect(css).toContain('animation: ease 2s;');
  });

  it('emits keyframe steps as one resource and only the referencing declaration as an atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/spinner.gss',
      source: `
        @keyframes fade {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .spinner { animation-name: fade; }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const className = replacement.module?.scopeSchema.exports.spinner?.selfClassName;
    expect(compiler.finalize().css).toBe(
      `@keyframes fade {\n` +
        `  from {\n    opacity: 0;\n  }\n` +
        `  to {\n    opacity: 1;\n  }\n` +
        `}\n\n.${className} {\n  animation-name: fade;\n}`
    );
  });

  it('rejects conflicting global @property registrations transactionally', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    compiler.replaceStylesheet({
      id: '/project/src/a.gss',
      source: '@property --brand { syntax: "<color>"; inherits: true; initial-value: red; }'
    });
    const replacement = compiler.replaceStylesheet({
      id: '/project/src/b.gss',
      source: '@property --brand { syntax: "<length>"; inherits: false; initial-value: 0px; }'
    });

    expect(replacement).toMatchObject({
      committed: false,
      generation: 1,
      diagnostics: [
        {
          code: 'GSS1301',
          phase: 'registry',
          reason: 'conflicting-global-resource'
        }
      ]
    });
    expect(compiler.finalize()).toMatchObject({ report: { modules: 1 } });
    expect(compiler.finalize().css).toContain('syntax: "<color>";');
    expect(compiler.finalize().css).not.toContain('syntax: "<length>";');
  });

  it('emits an @property registration as an indivisible global resource', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/theme.gss',
      source: `
        @property --brand {
          syntax: "<color>";
          inherits: true;
          initial-value: red;
        }
        .theme { --brand: blue; }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const className = replacement.module?.scopeSchema.exports.theme?.selfClassName;
    expect(compiler.finalize().css).toBe(
      `@property --brand {\n  syntax: "<color>";\n  inherits: true;\n  initial-value: red;\n}\n\n` +
        `.${className} {\n  --brand: blue;\n}`
    );
  });

  it('orders logical and physical properties across target accumulation deterministically', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: `
        .son { margin-inline: 1rem; }
        .father .son { margin-left: 2rem; }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    expect(compiler.finalize().manifest.rules.map((r) => r.property)).toEqual([
      'margin-inline',
      'margin-left'
    ]);
  });

  it('orders same-rule logical and physical properties deterministically', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/box.gss',
      source: '.box { margin-inline: 1rem; margin-left: 2rem; }'
    });

    expect(replacement).toMatchObject({ committed: true, generation: 1, diagnostics: [] });
    expect(compiler.finalize().manifest.rules.map((r) => r.property)).toEqual([
      'margin-inline',
      'margin-left'
    ]);
  });

  it('replaces and invalidates all:unset atomic module contributions without stale CSS', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/src/replaced-fallback.gss';

    compiler.replaceStylesheet({ id, source: '.card { all: unset; }' });
    expect(compiler.finalize()).toMatchObject({
      report: { atomicModules: 1, preservedModules: 0 }
    });

    compiler.replaceStylesheet({ id, source: '.card { color: red; }' });
    expect(compiler.finalize()).toMatchObject({
      report: { atomicModules: 1, preservedModules: 0 }
    });

    compiler.invalidate(id);
    expect(compiler.finalize()).toMatchObject({
      css: '',
      report: { modules: 0, atomicModules: 0, preservedModules: 0 }
    });
  });

  it('atomizes all:unset cleanly even in strict mode', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      atomizationFallback: 'error'
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/strict.gss',
      source: '.card { all: unset; }'
    });

    expect(replacement).toMatchObject({
      committed: true,
      generation: 1,
      diagnostics: []
    });
  });

  it('preserves conditions, layers, states, and importance around atomic all:unset CSS', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['components'],
      conditions: { media: ['(min-width: 40rem)'] }
    });

    compiler.replaceStylesheet({
      id: '/project/src/structured-fallback.gss',
      source: `
        @layer components {
          @media (min-width: 40rem) {
            .card:hover { all: unset !important; }
          }
        }
      `
    });

    const css = compiler.finalize().css;
    expect(css).toContain('@layer components {\n  @media (min-width: 40rem) {');
    expect(css).toContain(':hover {\n      all: unset !important;\n    }');
  });

  it('atomizes observed local class markers with all:unset cleanly', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/observed-fallback.gss',
      source: '.card:has(> .error) { all: unset; }'
    });

    expect(replacement).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic' }
    });
    expect(compiler.finalize().css).toContain(':has(> .');
    expect(compiler.finalize().css).toContain('all: unset;');
  });

  it.each(['is(.flag)', 'where(.flag)', 'not(.flag)', 'nth-child(1 of .flag)', 'has(.flag.other)'])(
    'atomizes functional selectors with all:unset cleanly without inventing an ancestor for :%s',
    (pseudo) => {
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const id = '/project/card.gss';
      const source = `.root .card:${pseudo} { color: red; all: unset }`;
      const result = session.replaceStylesheet({ id, source });
      expect(result).toMatchObject({
        committed: true,
        diagnostics: [],
        module: { compilationMode: 'atomic' }
      });
      expect(result.module!.scopeSchema.exports.root!.targets.flag).toBeUndefined();
    }
  );

  it('preserves descendant scope paths without changing the GSS export contract', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/nested-fallback.gss',
      source: '.father .son { all: unset; }'
    });

    const father = replacement.module?.scopeSchema.exports.father;
    expect(replacement.module?.compilationMode).toBe('atomic');
    expect(father?.selfClassName).toBe('');
    const atom = father!.targets.son!.selfClassName;
    expect(compiler.finalize().css).toContain(`.${atom} {\n  all: unset;`);
  });

  it('orders logical/physical writes across composable scopes alongside unknown properties cleanly', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    expect(
      compiler.replaceStylesheet({
        id: '/project/T.gss',
        source: '.x .y { margin-left:1px; future-paint:1 } .z .w { margin-inline-start:2px }'
      })
    ).toMatchObject({ committed: true, diagnostics: [] });
  });

  it('atomizes unknown properties and all:unset directly with 100% atomic coverage', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/fallback.gss',
      source: '.card { color: red; all: unset; unknown-prop: value; opacity: 0.5; }'
    });

    expect(replacement).toMatchObject({
      committed: true,
      module: {
        compilationMode: 'atomic',
        fallbackReasons: []
      },
      diagnostics: []
    });
    expect(compiler.finalize()).toMatchObject({
      report: {
        modules: 1,
        atomicModules: 1,
        preservedModules: 0,
        atomicCoverage: 1
      },
      manifest: {
        moduleDetails: [{ id: 'src/fallback.gss', compilationMode: 'atomic' }]
      }
    });
    expect(compiler.finalize().manifest.rules.map((r) => r.property)).toEqual([
      'color',
      'all',
      'unknown-prop',
      'opacity'
    ]);
  });

  it.each([
    ['border-inline-start', '3px solid red'],
    ['border-inline-end', '3px solid red'],
    ['border-block-start', '3px solid red'],
    ['border-block-end', '3px solid red'],
    ['order', '-1']
  ])(
    'atomizes %s directly alongside logical and physical size properties without preserved fallback',
    (property, value) => {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        namingMode: 'production'
      });
      const id = '/project/Card.gss',
        note = '.note{width:40px;inline-size:80px}';
      const withBadge = session.replaceStylesheet({
        id,
        source: `.badge{${property}:${value}}${note}`
      });
      expect(withBadge).toMatchObject({
        committed: true,
        diagnostics: [],
        module: {
          compilationMode: 'atomic',
          fallbackReasons: []
        }
      });
      expect(session.finalize().manifest.rules.map((r) => r.property)).toContain(property);
    }
  );

  it('atomizes logical border shorthands and subproperties cleanly in V2', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' }),
      id = '/project/Card.gss';
    expect(
      session.replaceStylesheet({
        id,
        source:
          '.badge[x]{border-inline-start:3px solid red}' +
          '.badge[y]{border-inline-start-color:blue}.badge:has(> .child){border-inline-start-color:green}'
      })
    ).toMatchObject({ committed: true, module: { compilationMode: 'atomic' } });
    expect(
      session.replaceStylesheet({
        id,
        source: '.panel .badge{border-left:5px dashed blue;border-inline-start:3px solid red}'
      })
    ).toMatchObject({ committed: true, module: { compilationMode: 'atomic' } });
    expect(session.finalize().manifest.rules.map((r) => r.property)).toEqual([
      'border-inline-start',
      'border-left'
    ]);
  });

  it('keeps leading underscores distinct from registered and custom properties in atomic mode', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/Card.gss',
      source: '.a { color: blue; _color: red; _--brand: green; __color: black; }'
    });
    expect(result).toMatchObject({
      committed: true,
      module: { compilationMode: 'atomic' },
      diagnostics: []
    });
    expect(compiler.finalize().manifest.rules).toHaveLength(4);
  });

  it('folds ASCII property names without turning the Kelvin sign into a registered property', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/Card.gss',
      source: '.a { BACKGROUND-COLOR: blue; bacKground-color: red; }'
    });
    expect(result).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    expect(compiler.finalize().manifest.rules).toHaveLength(2);
  });

  it.each([
    [':FiRsT-ChIlD::BeFoRe', ':first-child::before'],
    [':HaS(> .Item:EmPtY)', ':has(> .Item:empty)'],
    [
      ':Is(.Item, :WhErE(:NoT([data-mode="Dark"])))',
      ':is(.Item, :where(:not([data-mode="Dark"])))'
    ],
    [':NtH-ChIlD(2n of .Item)', ':nth-child(2n of .Item)']
  ])('uses the existing selector and scope identities for %s', (mixed, canonical) => {
    const compile = (suffix: string) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const result = compiler.replaceStylesheet({
        id: '/project/Card.gss',
        source: `.Card${suffix} { color: red }`
      });
      expect(result.committed).toBe(true);
      return { css: compiler.finalize().css, schema: result.module!.scopeSchema };
    };
    expect(compile(mixed)).toEqual(compile(canonical));
  });

  it('compiles non-standard pseudo names cleanly without GSS1101 blocking', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    for (const selector of ['.Card:ChecKed', '.Card:UnReGiStErEd(en)']) {
      expect(
        compiler.replaceStylesheet({
          id: '/project/Card.gss',
          source: `${selector} { color: red }`
        })
      ).toMatchObject({ committed: true, diagnostics: [] });
    }
  });

  it.each(['constructor', 'tostring'])(
    'atomizes inherited object keys used as unknown properties safely: %s',
    (property) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const id = '/project/src/properties.gss';
      expect(compiler.replaceStylesheet({ id, source: '.card { color: red; }' }).committed).toBe(
        true
      );
      const previous = compiler.finalize();
      const schema = compiler.getScopeSchema(id);
      const result = compiler.replaceStylesheet({ id, source: `.card { ${property}: 1; }` });
      expect(result).toMatchObject({
        committed: true,
        module: { compilationMode: 'atomic', fallbackReasons: [] }
      });
      expect(compiler.finalize().css).toContain(`${property}: 1;`);
      expect(compiler.replaceStylesheet({ id, source: '.card { color: red; }' }).committed).toBe(
        true
      );
      expect(compiler.finalize().css).toBe(previous.css);
      expect(compiler.getScopeSchema(id)).toEqual(schema);
    }
  );

  it('resolves grid family shorthand and longhand effects', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    compiler.replaceStylesheet({
      id: '/project/src/grid.gss',
      source: '.grid { grid-template-columns: 1fr; grid: auto / 2fr 1fr; }'
    });

    expect(compiler.finalize()).toMatchObject({ report: { modules: 1, rules: 1 } });
    expect(compiler.finalize().css).toContain('grid: auto / 2fr 1fr;');
    expect(compiler.finalize().css).not.toContain('grid-template-columns: 1fr;');
  });

  it('resolves border family shorthand and longhand effects', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    compiler.replaceStylesheet({
      id: '/project/src/border.gss',
      source: '.box { border-top-color: red; border: 1px solid blue; }'
    });

    expect(compiler.finalize()).toMatchObject({ report: { modules: 1, rules: 1 } });
    expect(compiler.finalize().css).toContain('border: 1px solid blue;');
    expect(compiler.finalize().css).not.toContain('border-top-color: red;');
  });

  it.each([
    ['.box { border-image: none 1; border: 1px solid blue; }', false],
    ['.box { border: 1px solid blue; border-image: none 1; }', true]
  ])('audits border shorthand reset of border-image effects: %s', (source, keepsBorderImage) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({ id: '/project/src/border-image.gss', source });
    expect(result.committed).toBe(true);
    const css = compiler.finalize().css;
    expect(css).toContain(`\n  border: 1px solid blue;\n`);
    expect(css.includes(`\n  border-image: none 1;\n`)).toBe(keepsBorderImage);
  });

  it('lets font shorthand reset the represented font-variant family', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/type.gss',
      source: '.text { font-variant: small-caps; font: 16px serif; }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const css = compiler.finalize().css;
    expect(css).toContain('font: 16px serif;');
    expect(css).not.toContain('font-variant: small-caps;');
  });

  it('keeps a later font-variant override after font shorthand', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/type.gss',
      source: '.text { font: 16px serif; font-variant: small-caps; }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const css = compiler.finalize().css;
    expect(css).toContain('font: 16px serif;');
    expect(css).toContain('font-variant: small-caps;');
    expect(css.indexOf('font: 16px serif;')).toBeLessThan(css.indexOf('font-variant: small-caps;'));
  });

  it('retains an important font-variant over a normal font shorthand', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/type.gss',
      source: '.text { font-variant: small-caps !important; font: 16px serif; }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const css = compiler.finalize().css;
    expect(css).toContain('font: 16px serif;');
    expect(css).toContain('font-variant: small-caps !important;');
  });

  it('expands a later shorthand and replaces the earlier longhand', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: '/project/src/box.gss',
      source: '.box { margin-left: 10px; margin: 0; }'
    });
    expect(replacement.diagnostics).toEqual([]);
    const snapshot = compiler.finalize();
    expect(snapshot.report).toMatchObject({ modules: 1, rules: 4 });
    expect(
      Object.fromEntries(snapshot.manifest.rules.map(({ property, value }) => [property, value]))
    ).toEqual({
      'margin-top': '0',
      'margin-right': '0',
      'margin-bottom': '0',
      'margin-left': '0'
    });
  });

  it('retains a later longhand override after safe shorthand expansion', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    compiler.replaceStylesheet({
      id: '/project/src/box.gss',
      source: '.box { margin: 0; margin-left: 10px; }'
    });
    const snapshot = compiler.finalize();
    expect(snapshot.report).toMatchObject({ modules: 1, rules: 4 });
    expect(
      Object.fromEntries(snapshot.manifest.rules.map(({ property, value }) => [property, value]))
    ).toEqual({
      'margin-top': '0',
      'margin-right': '0',
      'margin-bottom': '0',
      'margin-left': '10px'
    });
  });

  it('orders coactive condition rules by registered project order', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: {
        media: ['(min-width: 80rem)', '(min-width: 40rem)']
      }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/layout.gss',
      source: `
        @media (min-width: 40rem) { .layout { color: blue; } }
        @media (min-width: 80rem) { .layout { color: red; } }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const css = compiler.finalize().css;
    expect(css.indexOf('@media (min-width: 80rem)')).toBeLessThan(
      css.indexOf('@media (min-width: 40rem)')
    );
  });

  it('preserves a configured layer around a structural contextual atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['components']
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: '@layer components { .father > .son { color: red; } }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const fatherClass = replacement.module?.scopeSchema.exports.father?.selfClassName;
    const sonClass = replacement.module?.scopeSchema.exports.father?.targets.son?.selfClassName;
    expect(fatherClass).toContain('--layer_components--');
    expect(sonClass).toContain('--layer_components--');
    expect(compiler.finalize().css).toBe(
      `@layer components;\n\n@layer components {\n  .${fatherClass} > .${sonClass} {\n    color: red;\n  }\n}`
    );
  });

  it('retains canonical nested layer names and configured order across modules', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['framework.utilities', 'framework.base']
    });

    const utility = compiler.replaceStylesheet({
      id: '/project/src/utilities.gss',
      source: '@layer framework { @layer utilities { .probe { color: blue; } } }'
    });
    const base = compiler.replaceStylesheet({
      id: '/project/src/base.gss',
      source: '@layer framework { @layer base { .probe { color: red; } } }'
    });

    expect(utility.diagnostics).toEqual([]);
    expect(base.diagnostics).toEqual([]);
    expect(utility.module?.scopeSchema.exports.probe?.selfClassName).toContain(
      '--layer_framework_2e_utilities--'
    );
    expect(base.module?.scopeSchema.exports.probe?.selfClassName).toContain(
      '--layer_framework_2e_base--'
    );
    const css = compiler.finalize().css;
    expect(css).toBe(
      '@layer framework.utilities, framework.base;\n\n' +
        '@layer framework.utilities {\n' +
        `  .${utility.module?.scopeSchema.exports.probe?.selfClassName} {\n` +
        '    color: blue;\n' +
        '  }\n' +
        '}\n\n' +
        '@layer framework.base {\n' +
        `  .${base.module?.scopeSchema.exports.probe?.selfClassName} {\n` +
        '    color: red;\n' +
        '  }\n' +
        '}'
    );

    const reversed = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['framework.utilities', 'framework.base']
    });
    reversed.replaceStylesheet({
      id: '/project/src/base.gss',
      source: '@layer framework { @layer base { .probe { color: red; } } }'
    });
    reversed.replaceStylesheet({
      id: '/project/src/utilities.gss',
      source: '@layer framework { @layer utilities { .probe { color: blue; } } }'
    });
    expect(reversed.finalize().css).toBe(css);

    const reversedSourceAndConfig = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['framework.base', 'framework.utilities']
    });
    reversedSourceAndConfig.replaceStylesheet({
      id: '/project/src/nested.gss',
      source: [
        '@layer framework { @layer utilities { .probe { color: blue; } } }',
        '@layer framework { @layer base { .probe { color: red; } } }'
      ].join('\n')
    });
    const reversedCss = reversedSourceAndConfig.finalize().css;
    expect(reversedCss).toContain('@layer framework.base, framework.utilities;');
    expect(reversedCss.indexOf('@layer framework.base {')).toBeLessThan(
      reversedCss.indexOf('@layer framework.utilities {')
    );
  });

  it('keeps an authored unlayered name distinct in atomic, preserved and resource output', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['theme', 'unlayered', 'unlayered.inner']
    });
    const id = '/project/layers.gss';
    const source =
      '.a { color: red; } @layer unlayered { .b { color: red; } ' +
      '@layer inner { .c { color: blue; } } @keyframes pulse { to { opacity: 1; } } } ' +
      '@layer theme { .d { color: red; } }';
    const result = session.replaceStylesheet({ id, source });
    expect(result.diagnostics).toEqual([]);
    const { a, b, d } = result.module!.scopeSchema.exports;
    expect(a!.selfClassName).toBe(colorRedClass);
    expect(b!.selfClassName).toBe(
      colorRedClass.replace('--layer_unlayered', '--named-layer_unlayered')
    );
    expect(d!.selfClassName).toBe(colorRedClass.replace('layer_unlayered', 'layer_theme'));
    const { css, manifest } = session.finalize();
    expect(css).toContain('@layer unlayered {\n  @keyframes ');
    expect(css).toContain('@layer unlayered.inner {');
    expect(manifest.rules.find((rule) => rule.className === b!.selfClassName)?.origins).toEqual([
      {
        moduleId: 'layers.gss',
        range: {
          start: source.lastIndexOf('color: red;', source.indexOf('@layer inner')),
          end: source.indexOf(' } @layer inner')
        }
      }
    ]);
    const atomicUnknown = session.replaceStylesheet({
      id,
      source: '@layer unlayered { .a { future-paint: red; } }'
    });
    expect(atomicUnknown.module?.compilationMode).toBe('atomic');
    expect(session.finalize().css).toContain('@layer unlayered {\n  .');
  });

  it('compiles zero-config named layers cleanly without GSS1103 warnings', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '@layer components { .button { color: red; } }'
    });

    expect(replacement).toMatchObject({
      committed: true,
      diagnostics: []
    });
    expect(compiler.finalize().css).toContain('@layer components {');
  });

  it('plans a configured named cascade layer and emits its order prelude', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['reset', 'components']
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '@layer components { .button { color: red; } }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const className = replacement.module?.scopeSchema.exports.button?.selfClassName;
    expect(className).toContain('--layer_components--condition_base--');
    expect(compiler.finalize().css).toBe(
      `@layer reset, components;\n\n@layer components {\n  .${className} {\n    color: red;\n  }\n}`
    );
  });

  it('retains normal and important declarations across configured layers', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      layers: ['base', 'components']
    });
    const replacement = compiler.replaceStylesheet({
      id: '/project/src/layered-priority.gss',
      source: [
        '@layer components { .card { color: red !important; } }',
        '@layer base { .card { color: blue; } }'
      ].join('\n')
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const snapshot = compiler.finalize();
    expect(snapshot.css).toContain('@layer base, components;');
    expect(snapshot.manifest.rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          value: 'red',
          important: true,
          selector: expect.stringContaining('--layer_components')
        }),
        expect.objectContaining({
          value: 'blue',
          important: false,
          selector: expect.stringContaining('--layer_base')
        })
      ])
    );
  });

  it('preserves a registered condition around an ancestor-state atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { media: ['(hover: hover)'] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: '@media (hover: hover) { .father:hover .son { color: red; } }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const fatherClass = replacement.module?.scopeSchema.exports.father?.selfClassName;
    const sonClass = replacement.module?.scopeSchema.exports.father?.targets.son?.selfClassName;
    expect(fatherClass).toContain('--condition_media_3a__28_hover');
    expect(sonClass).toContain('--condition_media_3a__28_hover');
    expect(compiler.finalize().css).toBe(
      `@media (hover: hover) {\n  .${fatherClass}:hover .${sonClass} {\n    color: red;\n  }\n}`
    );
  });

  it('preserves a registered condition around an observed contextual atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { supports: ['selector(:has(*))'] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/card.gss',
      source: '@supports selector(:has(*)) { .card:has(.error) { color: red; } }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const cardClass = replacement.module?.scopeSchema.exports.card?.selfClassName;
    const errorClass = replacement.module?.scopeSchema.exports.error?.selfClassName;
    expect(cardClass).toContain('--condition_supports_3a_selector');
    expect(errorClass).toContain('--condition_supports_3a_selector');
    expect(compiler.finalize().css).toBe(
      `@supports selector(:has(*)) {\n  .${cardClass}:has(.${errorClass}) {\n    color: red;\n  }\n}`
    );
  });

  it('rewrites local classes inside native functional selectors without analyzing their relation', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: '/project/src/native-relations.gss',
      source:
        '.card:has(.error .warning) { color: red; } .card:is(.active, .disabled) { color: blue; }'
    });
    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const css = compiler.finalize().css;
    const marker = (name: string) => replacement.module?.scopeSchema.exports[name]?.selfClassName;
    expect(css).toContain(`:has(.${marker('error')} .${marker('warning')})`);
    expect(css).toContain(`:is(.${marker('active')},.${marker('disabled')})`);
  });

  it('preserves a registered condition around a structural contextual atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { media: ['(min-width: 40rem)'] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: '@media (min-width: 40rem) { .father > .son { color: red; } }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const fatherClass = replacement.module?.scopeSchema.exports.father?.selfClassName;
    const sonClass = replacement.module?.scopeSchema.exports.father?.targets.son?.selfClassName;
    expect(fatherClass).toContain('--condition_media_3a__28_min_2d_width');
    expect(sonClass).toContain('--condition_media_3a__28_min_2d_width');
    expect(compiler.finalize().css).toBe(
      `@media (min-width: 40rem) {\n  .${fatherClass} > .${sonClass} {\n    color: red;\n  }\n}`
    );
  });

  it('preserves a registered condition around an attribute atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { supports: ['selector(:has(*))'] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/tab.gss',
      source: `
        @supports selector(:has(*)) {
          .tab[aria-selected="true"] { color: red; }
        }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const className = replacement.module?.scopeSchema.exports.tab?.selfClassName;
    expect(className).toContain('--condition_supports_3a_selector_28__3a_has_28__2a__29__29_--');
    expect(compiler.finalize().css).toContain(
      `.${className}[aria-selected="true"] {\n    color: red;\n  }`
    );
  });

  it('preserves a registered condition around a pseudo-element atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { media: ['print'] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/article.gss',
      source: '@media print { .article::first-letter { color: red; } }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const className = replacement.module?.scopeSchema.exports.article?.selfClassName;
    expect(className).toContain('--condition_media_3a_print--state_self--pseudo_first_2d_letter--');
    expect(compiler.finalize().css).toBe(
      `@media print {\n  .${className}::first-letter {\n    color: red;\n  }\n}`
    );
  });

  it('preserves a registered condition around a state atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { media: ['(hover: hover)'] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '@media (hover: hover) { .button:hover { color: red; } }'
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const className = replacement.module?.scopeSchema.exports.button?.selfClassName;
    expect(className).toContain('--condition_media_3a__28_hover_3a__20_hover_29_--state_hover--');
    expect(compiler.finalize().css).toBe(
      `@media (hover: hover) {\n  .${className}:hover {\n    color: red;\n  }\n}`
    );
  });

  it.each([
    ['supports', '(display: grid)'],
    ['container', 'sidebar (min-width: 30rem)']
  ])('plans a registered @%s condition', (kind, query) => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { [kind]: [query] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/layout.gss',
      source: `@${kind} ${query} { .layout { display: block; } }`
    });

    expect(replacement.diagnostics).toEqual([]);
    const className = replacement.module?.scopeSchema.exports.layout?.selfClassName;
    expect(compiler.finalize().css).toBe(
      `@${kind} ${query} {\n  .${className} {\n    display: block;\n  }\n}`
    );
  });

  it('compiles zero-config @media conditions cleanly without GSS1102 warnings', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/layout.gss',
      source: '@media (orientation: landscape) { .layout { display: block; } }'
    });

    expect(replacement).toMatchObject({
      committed: true,
      generation: 1,
      diagnostics: []
    });
    expect(compiler.finalize().css).toContain('@media (orientation: landscape)');
  });

  it('plans a registered @media condition around a pure atom', () => {
    const compiler = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { media: ['(min-width: 40rem)'] }
    });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/layout.gss',
      source: '@media (min-width: 40rem) { .layout { display: block; } }'
    });

    expect(replacement.diagnostics).toEqual([]);
    const className = replacement.module?.scopeSchema.exports.layout?.selfClassName;
    expect(className).toContain('--condition_media_3a__28_min_2d_width_3a__20_40rem_29_--');
    expect(compiler.finalize().css).toBe(
      `@media (min-width: 40rem) {\n  .${className} {\n    display: block;\n  }\n}`
    );
  });

  it.each([
    ['[aria-invalid="true"]', '[aria-invalid="true"]'],
    ['> img', '> img'],
    [':focus', ':focus']
  ])(
    'plans the residual :has(%s) observation without a local export',
    (authoredObservation, normalizedObservation) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });

      const replacement = compiler.replaceStylesheet({
        id: '/project/src/card.gss',
        source: `.card:has(${authoredObservation}) { color: red; }`
      });

      expect(replacement.diagnostics).toEqual([]);
      expect(Object.keys(replacement.module?.scopeSchema.exports ?? {})).toEqual(['card']);
      const cardClass = replacement.module?.scopeSchema.exports.card?.selfClassName;
      expect(cardClass).toContain('--residual_');
      expect(compiler.finalize().css).toBe(
        `.${cardClass}:has(${normalizedObservation}) {\n  color: red;\n}`
      );
    }
  );

  it.each(['before', 'after'])(
    'retains the declared scope of an empty standalone ::%s rule',
    (pseudo) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const result = compiler.replaceStylesheet({
        id: 'EmptyPseudo.gss',
        source: `.card::${pseudo} {}`
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      expect(result.module!.scopeSchema.exports).toEqual({
        card: { selfClassName: '', targets: {} }
      });
      expect(compiler.getScopeSchema('EmptyPseudo.gss')).toEqual(result.module!.scopeSchema);
      expect(compiler.finalize().css).toBe('');
    }
  );

  it.each(['before', 'after'])(
    'retains declared descendant scopes and prefixes of an empty ::%s rule',
    (pseudo) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const result = compiler.replaceStylesheet({
        id: 'EmptyDescendantPseudo.gss',
        source: `.outer .icon::${pseudo} {}`
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      expect(result.module!.scopeSchema.exports).toEqual({
        outer: { selfClassName: '', targets: { icon: { selfClassName: '', targets: {} } } }
      });
      expect(compiler.finalize().css).toBe('');
    }
  );

  it('retains empty pseudo paths beside populated pseudo paths without manufacturing declarations', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: 'MixedPseudo.gss',
      source: [
        '.card::before { color: red; }',
        '.empty::after {}',
        '.outer .icon::before {}',
        '.outer .middle .leaf:disabled::after {}'
      ].join('\n')
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const card = result.module!.scopeSchema.exports.card!;
    expect(card.selfClassName).toContain('--pseudo_before--property_color--value_red--');
    expect(result.module!.scopeSchema.exports).toEqual({
      card,
      empty: { selfClassName: '', targets: {} },
      outer: {
        selfClassName: '',
        targets: {
          icon: { selfClassName: '', targets: {} },
          middle: { selfClassName: '', targets: { leaf: { selfClassName: '', targets: {} } } }
        }
      }
    });
    expect(compiler.finalize().css).toBe(`.${card.selfClassName}::before {\n  color: red;\n}`);
    expect(compiler.finalize().manifest.rules).toHaveLength(1);
  });

  it.each(['', '.other:hover { opacity: 0.5 }'])(
    'binds terminal declarations across conditions and layers with %s',
    (extra) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const result = compiler.replaceStylesheet({
        id: 'Responsive.gss',
        source: `.panel .title { margin: 2px }
          .list .title p { color: red }
          @layer ui { @media (min-width: 600px) {
            .title { color: green }
            .title::before { content: "!" }
          } }
          ${extra}`
      });
      const { panel, list, title } = result.module!.scopeSchema.exports;
      expect(title!.selfClassName.split(' ')).toHaveLength(2);
      for (const owner of [panel, list]) {
        expect(owner!.targets.title!.selfClassName.split(' ')).toEqual(
          expect.arrayContaining(title!.selfClassName.split(' '))
        );
      }
    }
  );

  it('keeps an unknown :self predicate separate from unconditional atoms', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: 'States.gss',
      source: '.base { color:red } .test:self { color:red } .test:self::before { color:blue }'
    });
    const { base } = result.module!.scopeSchema.exports;
    const css = compiler.finalize().css;
    expect(css).toContain(`.${base!.selfClassName} {`);
    expect(css).toContain(':self {');
    expect(css).toContain(':self::before {');
  });

  it('binds local slotted selectors per module and preserves global and transition names', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    for (const id of ['A.gss', 'B.gss']) {
      const result = compiler.replaceStylesheet({
        id,
        source: `.slot::slotted(:is(.item,:global(.ext))) {color:red}
          .slot:has(.flag)::slotted(.item) {color:blue}
          .card::view-transition-old(*.hero) {opacity:0}`
      });
      const { item, ext, hero } = result.module!.scopeSchema.exports;
      expect(ext).toBeUndefined();
      expect(hero).toBeUndefined();
      const css = compiler.finalize().css;
      expect(css).toContain(`::slotted(:is(.${item!.selfClassName},.ext))`);
      expect(css).toContain(`)::slotted(.${item!.selfClassName})`);
      expect(css).toContain('::view-transition-old(*.hero)');
    }
    expect(compiler.finalize().css.match(/::slotted\(:is/g)).toHaveLength(2);
  });

  it('accumulates terminal pseudo declarations into declared descendant targets and structural prefixes', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: 'PseudoTree.gss',
      source: [
        '.icon::before { content: "before"; color: red; }',
        '.icon:disabled::after { content: "after"; }',
        '.outer .icon .leaf { color: black; }'
      ].join('\n')
    });
    expect(replacement.committed).toBe(true);
    expect(replacement.diagnostics).toEqual([]);
    const scopes = replacement.module!.scopeSchema.exports;
    expect(scopes.outer!.targets.icon!.selfClassName.split(' ')).toEqual(
      expect.arrayContaining(scopes.icon!.selfClassName.split(' '))
    );
    expect(Object.keys(scopes.outer!.targets.icon!.targets)).toEqual(['leaf']);
    expect(compiler.finalize().css).toContain('::before');
    expect(compiler.finalize().css).toContain(':disabled::after');
  });

  it('does not infer pseudo ownership ancestry across runtime sibling paths or wrong-order names', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: 'PseudoProof.gss',
      source: [
        '.icon::after { content: "terminal"; }',
        '.outer .middle .icon::before { content: "owned"; }',
        '.middle .outer .icon { color: black; }',
        '.unrelated .icon { color: black; }',
        '.outer .middle .extra .icon { color: black; }'
      ].join('\n')
    });
    expect(replacement.committed).toBe(true);
    const scopes = replacement.module!.scopeSchema.exports;
    const terminal = scopes.icon!.selfClassName;
    for (const scope of [
      scopes.middle!.targets.outer!.targets.icon!,
      scopes.unrelated!.targets.icon!
    ]) {
      expect(scope.selfClassName).toContain(terminal);
      expect(scope.selfClassName).not.toContain('--pseudo_before--');
    }
    // A separate sibling-only target must not borrow the authored ownership ancestry.
    const isolated = compiler.replaceStylesheet({
      id: 'SiblingOnly.gss',
      source:
        '.icon::after { content: "terminal"; } .outer .icon::before { content: "owned"; } .outer .middle + .icon { color: black; }'
    });
    expect(isolated.committed).toBe(true);
    const siblingIcon = isolated.module!.scopeSchema.exports.outer!.targets.middle!.targets.icon!;
    expect(siblingIcon.selfClassName).toContain('--pseudo_after--');
    expect(siblingIcon.selfClassName).not.toContain('--pseudo_before--');
    expect(scopes.outer!.targets.middle!.targets.extra!.targets.icon!.selfClassName).toContain(
      '--pseudo_before--'
    );
  });

  it.each([
    'checked',
    'disabled',
    'required',
    'optional',
    'valid',
    'invalid',
    'user-valid',
    'user-invalid',
    'in-range',
    'out-of-range',
    'placeholder-shown',
    'read-only',
    'read-write',
    'indeterminate',
    'link',
    'any-link',
    'visited',
    'target',
    'enabled',
    'default',
    'open',
    'modal',
    'fullscreen',
    'popover-open',
    'picture-in-picture',
    'seeking',
    'buffering',
    'stalled',
    'muted',
    'volume-locked',
    'current',
    'past',
    'future',
    'defined',
    'first-child',
    'last-child',
    'only-child',
    'first-of-type',
    'last-of-type',
    'only-of-type',
    'empty',
    'root',
    'not(:first-child)',
    'is(:first-child,:nth-child(2n + 1))',
    'checked:disabled'
  ])('preserves current :%s on distinct before/after atoms at one base scope', (state) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: 'CurrentPseudo.gss',
      source: `.control:${state}::before { content: "before"; } .control:${state}::after { content: "after"; }`
    });
    expect(replacement.committed).toBe(true);
    expect(replacement.diagnostics).toEqual([]);
    const scopes = replacement.module!.scopeSchema.exports;
    expect(Object.keys(scopes)).toEqual(['control']);
    expect(scopes.control!.targets).toEqual({});
    const classes = scopes.control!.selfClassName.split(' ');
    expect(classes).toHaveLength(2);
    const css = compiler.finalize().css;
    for (const pseudo of ['before', 'after']) {
      const token = classes.find((name) => name.includes(`--pseudo_${pseudo}--`));
      expect(token).toBeTruthy();
      expect(css).toContain(`.${token}:${state}::${pseudo} {\n  content: "${pseudo}";\n}`);
    }
  });

  it('passes native nth-child formulas through and maps local of classes to identity markers', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: 'Nth.gss',
      source:
        '.item:nth-child(2n + 1) { color: red; } .item:nth-last-child(2n of .visible, .selected) { color: blue; }'
    });
    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const visible = replacement.module!.scopeSchema.exports.visible!.selfClassName;
    const selected = replacement.module!.scopeSchema.exports.selected!.selfClassName;
    expect(visible).toContain('gss-');
    expect(selected).toContain('gss-');
    const css = compiler.finalize().css;
    expect(css).toContain(':nth-child(2n + 1)');
    expect(css).toContain(`:nth-last-child(2n of .${visible}, .${selected})`);
    expect(css).not.toContain(':nth-last-child(2n of .visible');
  });

  it('keeps nth-of global compounds external while mapping following local branches', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/GlobalNth.gss',
      source: '.item:nth-child(2n of :global(.external.active), .local) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const scopes = result.module!.scopeSchema.exports;
    expect(Object.keys(scopes).sort()).toEqual(['item', 'local']);
    expect(compiler.finalize().css).toContain(
      `:nth-child(2n of .external.active, .${scopes.local!.selfClassName})`
    );
    expect(compiler.finalize().css).not.toContain(':global(');
  });

  it.each(['a, b', '( spaced', 'a,  b( c'])(
    'preserves quoted functional attribute text %s',
    (value) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const result = compiler.replaceStylesheet({
        id: '/project/QuotedSelector.gss',
        source: `.item:is([data-label="${value}"]) { color: red; }`
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      expect(compiler.finalize().css).toContain(`:is([data-label="${value}"])`);
    }
  );

  it('unwraps nested global pseudos without creating external scope markers', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/NestedGlobal.gss',
      source: '.item:not(:global(.external:not(:global(.nested)))) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    expect(Object.keys(result.module!.scopeSchema.exports)).toEqual(['item']);
    const css = compiler.finalize().css;
    expect(css).toContain(':not(.external:not(.nested))');
    expect(css).not.toContain(':global(');
  });

  it('preserves escaped local identities, external spelling and attribute values in nested selectors', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/EscapedSelector.gss',
      source: String.raw`
      .item:is(.a\+b, :global(.external\+name)):not([data-label="a, b( c\20 d"]) { color: red; }
    `
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const marker = result.module!.scopeSchema.exports['a+b']!.selfClassName;
    const css = compiler.finalize().css;
    expect(Object.keys(result.module!.scopeSchema.exports).sort()).toEqual(['a+b', 'item']);
    expect(css).toContain(`.${marker}`);
    expect(css).toContain(String.raw`.external\+name`);
    expect(css).toContain(String.raw`[data-label="a, b( c\20 d"]`);
    expect(css).not.toContain(':global(');
  });

  it('separates equality conditions by decoded name and value across modules', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const register = (file: string, condition: string) => {
      const result = session.replaceStylesheet({
        id: '/project/' + file,
        source: `.a[${condition}] { color: red }`
      });
      expect(result.committed).toBe(true);
      return result.module!.scopeSchema.exports.a!.selfClassName;
    };
    const inName = register('name.gss', String.raw`data\=x="y"`);
    const inValue = register('value.gss', 'data="x=y"');
    expect(register('equivalent.gss', String.raw`data\3d x="y"`)).toBe(inName);
    expect(inValue).toBe(
      'gss-a--layer_unlayered--condition_base--state_attribute_3a_data_3d_x_3d_y--property_color--value_red--importance_normal'
    );
    expect(inName).not.toBe(inValue);
    expect(
      session
        .finalize()
        .manifest.rules.map((rule) => rule.selector)
        .sort()
    ).toEqual([`.${inName}` + String.raw`[data\=x="y"]`, `.${inValue}[data="x=y"]`].sort());
  });

  it.each([String.raw`x\:y`, String.raw`x\.y`, String.raw`x\\y`, String.raw`x\ y`])(
    'round-trips the same identifier in an attribute and an observed tag: %s',
    (name) => {
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const result = session.replaceStylesheet({
        id: '/project/escaped.gss',
        source: `.a[${name}="ok"] { color: red } .b:has(${name}) { opacity: 1 }`
      });
      expect(result.committed).toBe(true);
      const { css } = session.finalize();
      expect(css).toContain(`[${name}="ok"]`);
      expect(css).toContain(`:has(${name})`);
      expect(Object.keys(result.module!.scopeSchema.exports).sort()).toEqual(['a', 'b']);
    }
  );

  it('keeps repeated focus in both the emitted selector and its atom identity', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({
      id: '/project/focus.gss',
      source: '.a:focus,.b:focus:focus { color: red }'
    });
    expect(result.committed).toBe(true);
    const scopes = result.module!.scopeSchema.exports;
    const one = scopes.a!.selfClassName;
    const two = scopes.b!.selfClassName;
    expect(one).not.toBe(two);
    expect(session.finalize().manifest.rules.map(matchingSelector).sort()).toEqual(
      [`.${one}:focus`, `.${two}:focus:focus`].sort()
    );
  });

  it('preserves escaped terminal spaces in local and global functional class names', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/TerminalSpace.gss',
      source: String.raw`
      .item:is(.a\ ) { color: red; } .externalItem:is(:global(.external\ )) { color: blue; }
    `
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const scopes = result.module!.scopeSchema.exports;
    expect(Object.keys(scopes).sort()).toEqual(['a ', 'externalItem', 'item']);
    expect(compiler.finalize().css).toContain(`:is(.${scopes['a ']!.selfClassName})`);
    expect(compiler.finalize().css).toContain(String.raw`:is(.external\ )`);
  });

  it('unwraps directly nested global wrappers without reusing removed AST nodes', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/DirectGlobal.gss',
      source: '.item:not(:global(:global(.external.active))) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    expect(Object.keys(result.module!.scopeSchema.exports)).toEqual(['item']);
    expect(compiler.finalize().css).toContain(':not(.external.active)');
    expect(compiler.finalize().css).not.toContain(':global(');
  });

  it.each([
    '.item[data-label="a\\a b"]',
    '.source[data-label="a\\a b"] + .item',
    '.item:has([data-label="a\\a b"])'
  ])('retains escaped attribute control characters in %s', (selector) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/EscapedAttribute.gss',
      source: `${selector} { color: red; }`
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const css = compiler.finalize().css;
    // CSS \\a is a newline, whereas JSON's \\n is the literal CSS letter n.
    expect(css).toMatch(/\[data-label="a\\[aA] b"\]/);
  });

  it('rewrites functional runtime-source classes through the same local marker owner', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: '/project/RuntimeFilter.gss',
      source: '.active { display: block; } .trigger:is(.active) + .item { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const classes = result.module!.scopeSchema.exports.active!.selfClassName.split(' ');
    const marker = classes.find((name) => name.startsWith('gss-s--'));
    expect(marker).toBeDefined();
    expect(compiler.finalize().css).toContain(`:is(.${marker}) + .`);
    expect(compiler.finalize().css).not.toContain(':is(.active)');
  });

  it('resolves pseudo effects only within a closed target and keeps host/before/after separate', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: 'PseudoCascade.gss',
      source: [
        '.icon { color: black; }',
        '.icon::before { color: red !important; margin: 1px 2px 3px 4px; }',
        '.outer .icon::before { color: blue; margin-left: 9px; }',
        '.outer .icon::before { margin-left: 11px; }',
        '.icon::after { color: green; }',
        '.outer .middle .icon {}'
      ].join('\n')
    });
    expect(replacement.committed).toBe(true);
    const target = replacement.module!.scopeSchema.exports.outer!.targets.middle!.targets.icon!;
    expect(target.targets).toEqual({});
    const css = compiler.finalize().css;
    const tokens = target.selfClassName.split(' ');
    const selectedRules = tokens
      .map((token) => css.split('\n\n').filter((rule) => rule.startsWith(`.${token}`)))
      .flat();
    expect(
      selectedRules.some(
        (rule) => rule.includes('::before') && rule.includes('color: red !important;')
      )
    ).toBe(true);
    expect(
      selectedRules.some((rule) => rule.includes('::before') && rule.includes('margin-left: 11px;'))
    ).toBe(true);
    expect(
      selectedRules.some((rule) => rule.includes('::after') && rule.includes('color: green;'))
    ).toBe(true);
    expect(target.selfClassName).toContain(
      colorRedClass
        .replace('--property_', '--pseudo_before--property_')
        .replace('--importance_normal', '--importance_important')
    );
    expect(target.selfClassName).not.toContain('--value_blue--');
    expect(target.selfClassName).toContain('--state_self--property_color--value_black--');
  });

  it.each([false, true])(
    'retains authored pseudo specificity without strengthening reusable atoms (reverse=%s)',
    (reverse) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const priority = [
        '.icon:disabled::before { color: blue; }',
        '.outer .middle .icon::before { content: "x"; color: red; }'
      ];
      const replacement = compiler.replaceStylesheet({
        id: 'PseudoPriority.gss',
        source: [
          ...(reverse ? priority.reverse() : priority),
          '.icon::after { content: "after"; color: green; }',
          '.outer .middle .icon:disabled::after { color: purple !important; }',
          '.unrelated .icon { color: black; }'
        ].join('\n')
      });
      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      const scopes = replacement.module!.scopeSchema.exports;
      const target = scopes.outer!.targets.middle!.targets.icon!;
      const selected = compiler
        .finalize()
        .manifest.rules.filter(({ className }) =>
          target.selfClassName.split(' ').includes(className)
        );
      const red = selected.find(({ property, value }) => property === 'color' && value === 'red')!;
      expect(red.selector).toBe(`${`.${red.className}`.repeat(3)}::before`);
      const blue = selected.find(
        ({ property, value }) => property === 'color' && value === 'blue'
      )!;
      expect(blue.selector).toBe(`.${blue.className}:disabled::before`);
      const purple = selected.find(({ value }) => value === 'purple')!;
      expect(purple).toMatchObject({
        important: true,
        selector: `${`.${purple.className}`.repeat(3)}:disabled::after`
      });
      expect(scopes.unrelated!.targets.icon!.selfClassName.split(' ')).toContain(blue.className);
      expect(scopes.unrelated!.targets.icon!.selfClassName.split(' ')).not.toContain(red.className);
      expect(scopes.icon!.selfClassName.split(' ')).not.toContain(red.className);
    }
  );

  it.each([false, true])(
    'resolves authored order only inside a closed pseudo predicate (reverse=%s)',
    (reverse) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const rules = [
        '.a .icon:disabled::before { color: red; }',
        '.b .icon:disabled::before { color: blue; }'
      ];
      const result = compiler.replaceStylesheet({
        id: 'ClosedPseudo.gss',
        source: [...(reverse ? rules.reverse() : rules), '.a .b .icon { content: "x"; }'].join('\n')
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      const tokens =
        result.module!.scopeSchema.exports.a!.targets.b!.targets.icon!.selfClassName.split(' ');
      const colors = compiler
        .finalize()
        .manifest.rules.filter(
          ({ className, property }) => property === 'color' && tokens.includes(className)
        );
      expect(colors.map(({ value }) => value)).toEqual([reverse ? 'red' : 'blue']);
      expect(colors[0]!.selector).toBe(`${`.${colors[0]!.className}`.repeat(2)}:disabled::before`);
    }
  );

  it.each([false, true])(
    'isolates identical pseudo values at distinct authored priorities across registration order (reverse=%s)',
    (reverse) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const modules = [
        { id: 'StrongPseudo.gss', source: '.outer .middle .icon::before { color: red; }' },
        {
          id: 'WeakPseudo.gss',
          source: '.icon::before { color: red; } .icon:disabled::before { color: blue; }'
        }
      ];
      for (const module of reverse ? modules.reverse() : modules) {
        expect(compiler.replaceStylesheet(module).committed).toBe(true);
      }
      const strong =
        compiler.getScopeSchema('StrongPseudo.gss')!.exports.outer!.targets.middle!.targets.icon!
          .selfClassName;
      const weak = compiler
        .getScopeSchema('WeakPseudo.gss')!
        .exports.icon!.selfClassName.split(' ');
      expect(weak).not.toContain(strong);
      const red = compiler.finalize().manifest.rules.filter(({ value }) => value === 'red');
      expect(red).toHaveLength(2);
      for (const rule of red) {
        expect(rule.selector).toBe(
          `${`.${rule.className}`.repeat(rule.className === strong ? 3 : 1)}::before`
        );
      }
    }
  );

  it.each([false, true])(
    'orders accumulated pseudo coactivity via order slots cleanly without GSS1205 (reverse=%s)',
    (reverse) => {
      for (const fallback of [false, true]) {
        const compiler = createGssCompilerSession({ projectRoot: '/project' });
        const id = 'PseudoAmbiguity.gss';
        const conflicts = [
          '.a .icon:checked::before { color: red; }',
          '.b .icon:disabled::before { color: blue; }'
        ];
        const replacement = compiler.replaceStylesheet({
          id,
          source: [
            ...(reverse ? conflicts.reverse() : conflicts),
            '.a .b .icon { content: "x"; }',
            ...(fallback ? ['.fallback { unknown-effect: 1; }'] : [])
          ].join('\n')
        });
        expect(replacement).toMatchObject({
          committed: true,
          diagnostics: [],
          module: { compilationMode: 'atomic' }
        });
      }
    }
  );

  it.each(['', ' !important'])(
    'accepts a dominating accumulated pseudo intersection (%s)',
    (importance) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: 'PseudoIntersection.gss',
        source: [
          `.a .icon:checked::before { color: red${importance}; }`,
          `.b .icon:disabled::before { color: blue${importance}; }`,
          `.a .b .icon:checked:disabled::before { color: green${importance}; }`,
          '.a .b .icon { content: "x"; }'
        ].join('\n')
      });
      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      const target = replacement.module!.scopeSchema.exports.a!.targets.b!.targets.icon!;
      const green = compiler
        .finalize()
        .manifest.rules.find(
          ({ className, value }) =>
            value === 'green' && target.selfClassName.split(' ').includes(className)
        )!;
      expect(green.selector).toBe(`${`.${green.className}`.repeat(3)}:checked:disabled::before`);
      expect(green.important).toBe(Boolean(importance));
    }
  );

  it('accepts an accumulated explicit intersection that dominates by importance', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    expect(
      compiler.replaceStylesheet({
        id: 'ImportantIntersection.gss',
        source: [
          '.a .b .icon:checked::before { color: red; }',
          '.a .b .icon:disabled::before { color: blue; }',
          '.icon:checked:disabled::before { color: green !important; }'
        ].join('\n')
      })
    ).toMatchObject({ committed: true, diagnostics: [] });
  });

  it.each([
    '.a .b .icon:checked:disabled::after { color: green !important; }',
    '.a .b .icon:checked:disabled::before { color: green; }',
    '.icon:checked:disabled::before { color: green !important; }'
  ])(
    'orders non-dominating or different-subject pseudo intersections via order slots without GSS1205: %s',
    (intersection) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const result = compiler.replaceStylesheet({
        id: 'InvalidIntersection.gss',
        source: [
          '.a .b .icon:checked::before { color: red !important; }',
          '.a .b .icon:disabled::before { color: blue !important; }',
          intersection
        ].join('\n')
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      expect(compiler.finalize().manifest.rules.length).toBeGreaterThanOrEqual(2);
    }
  );

  it('keeps element/before/after accumulated coactivity independent', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    expect(
      compiler.replaceStylesheet({
        id: 'PseudoSubjects.gss',
        source: [
          '.a .icon:checked::before { color: red; }',
          '.b .icon:disabled::after { color: blue; }',
          '.a .b .icon:disabled { color: green; }'
        ].join('\n')
      })
    ).toMatchObject({ committed: true, diagnostics: [] });
  });

  it('composes a current-element state with a pseudo-element', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: '.control:hover::before { color: red; }'
    });

    expect(replacement.diagnostics).toEqual([]);
    const className = replacement.module?.scopeSchema.exports.control?.selfClassName;
    expect(className).toContain('--state_hover--pseudo_before--');
    expect(compiler.finalize().css).toBe(`.${className}:hover::before {\n  color: red;\n}`);
  });

  it.each([
    'before',
    'after',
    'placeholder',
    'marker',
    'file-selector-button',
    'backdrop',
    'first-line',
    'first-letter',
    'selection',
    'cue',
    'target-text',
    'spelling-error',
    'grammar-error'
  ])('plans the supported ::%s pseudo-element', (pseudoElement) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: `.control::${pseudoElement} { color: red; }`
    });

    expect(replacement.diagnostics).toEqual([]);
    const className = replacement.module?.scopeSchema.exports.control?.selfClassName;
    expect(className).toContain(
      `--pseudo_${pseudoElement.replaceAll('-', '_2d_')}--property_color--`
    );
    expect(compiler.finalize().css).toBe(`.${className}::${pseudoElement} {\n  color: red;\n}`);
  });

  it('preserves a pseudo state on an observed local class', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/card.gss',
      source: '.card:has(.error:hover) { color: red; }'
    });

    expect(replacement.diagnostics).toEqual([]);
    const cardClass = replacement.module?.scopeSchema.exports.card?.selfClassName;
    const errorClass = replacement.module?.scopeSchema.exports.error?.selfClassName;
    expect(cardClass).toContain('--state_hover--');
    expect(compiler.finalize().css).toBe(
      `.${cardClass}:has(.${errorClass}:hover) {\n  color: red;\n}`
    );
  });

  it('expands a :has() selector list into independent observed branches', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/card.gss',
      source: '.card:has(.error, > .warning) { color: red; }'
    });

    expect(replacement.diagnostics).toEqual([]);
    const exports = replacement.module?.scopeSchema.exports;
    const subjectMarkers = exports?.card?.selfClassName.split(' ') ?? [];
    const errorSubject = subjectMarkers.find((marker) => marker.endsWith('--observed_error'));
    const warningSubject = subjectMarkers.find((marker) => marker.endsWith('--observed_warning'));
    const errorObserved = exports?.error?.selfClassName;
    const warningObserved = exports?.warning?.selfClassName;
    expect(subjectMarkers).toHaveLength(2);
    expect(compiler.finalize()).toMatchObject({ report: { modules: 1, rules: 2 } });
    expect(compiler.finalize().css).toContain(
      `.${errorSubject}:has(.${errorObserved},> .${warningObserved}):where(:has(.${errorObserved})) {\n  color: red;\n}`
    );
    expect(compiler.finalize().css).toContain(
      `.${warningSubject}:has(.${errorObserved},> .${warningObserved}):where(:has(> .${warningObserved})) {\n  color: red;\n}`
    );
  });

  it.each([
    ['>', 'child'],
    ['+', 'adjacent'],
    ['~', 'general_2d_sibling']
  ])('plans the :has(%s .error) observed relation', (combinator, encodedRelation) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/card.gss',
      source: `.card:has(${combinator} .error) { color: red; }`
    });

    expect(replacement.diagnostics).toEqual([]);
    const cardClass = replacement.module?.scopeSchema.exports.card?.selfClassName;
    const errorClass = replacement.module?.scopeSchema.exports.error?.selfClassName;
    expect(cardClass).toContain(`--relation_${encodedRelation}--`);
    expect(compiler.finalize().css).toBe(
      `.${cardClass}:has(${combinator} .${errorClass}) {\n  color: red;\n}`
    );
  });

  it('plans :has() as a subject-observed contextual relation', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/card.gss',
      source: '.card:has(.error) { color: red; }'
    });

    const subjectMarker =
      'gss-hs--module_src_2f_card_2e_gss--subject_card--relation_descendant--observed_error';
    const observedMarker =
      'gss-ho--module_src_2f_card_2e_gss--subject_card--relation_descendant--observed_error';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      card: { selfClassName: subjectMarker, targets: {} },
      error: { selfClassName: observedMarker, targets: {} }
    });
    expect(compiler.finalize().css).toBe(
      `.${subjectMarker}:has(.${observedMarker}) {\n  color: red;\n}`
    );
  });

  it('uses zero specificity for :where() during ambiguity analysis', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: `
        .control:where(:hover) { color: red; }
        .control:focus { color: blue; }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    expect(compiler.finalize().report.rules).toBe(2);
  });

  it('applies zero specificity to a where-wrapped attribute condition', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: '/project/src/where-attribute.gss',
      source: [
        '.control:where([data-mode=ready]) { color: red; }',
        '.control:focus { color: blue; }'
      ].join('\n')
    });
    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
  });

  it('counts an is-wrapped attribute condition toward specificity', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: '/project/src/is-attribute.gss',
      source: [
        '.control:is([data-mode=ready]) { color: red; }',
        '.control:focus { color: blue; }'
      ].join('\n')
    });
    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    expect(compiler.finalize().manifest.rules.map((r) => r.value)).toEqual(['red', 'blue']);
  });

  it('accepts mutually exclusive positive and negative state conditions', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: `
        .control:disabled { color: red; }
        .control:not(:disabled) { color: blue; }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    expect(compiler.finalize().report.rules).toBe(2);
  });

  it.each([
    [':not(:disabled)', ':not(:disabled)'],
    [':is(:hover, :focus-visible)', ':is(:focus-visible,:hover)'],
    [':where(:hover, :active)', ':where(:active,:hover)']
  ])('plans the supported functional condition %s', (authoredCondition, normalizedCondition) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: `.control${authoredCondition} { color: red; }`
    });

    expect(replacement.diagnostics).toEqual([]);
    const className = replacement.module?.scopeSchema.exports.control?.selfClassName;
    expect(className).toContain('--property_color--value_red--');
    expect(compiler.finalize().css).toBe(`.${className}${normalizedCondition} {\n  color: red;\n}`);
  });

  it('canonicalizes equivalent state intersections for global atom reuse', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    compiler.replaceStylesheet({
      id: '/project/src/a.gss',
      source: '.button:hover:focus { color: red; }'
    });
    compiler.replaceStylesheet({
      id: '/project/src/b.gss',
      source: '.button:focus:hover { color: red; }'
    });

    expect(compiler.finalize()).toMatchObject({
      report: { modules: 2, rules: 1 },
      manifest: {
        rules: [{ sources: ['src/a.gss', 'src/b.gss'] }]
      }
    });
  });

  it('accepts coactive state conflicts with an explicit intersection winner', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: `
        .button:hover { color: red; }
        .button:focus { color: blue; }
        .button:hover:focus { color: purple; }
      `
    });

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    expect(compiler.finalize().css).toContain(
      '--state_focus_3a_hover--property_color--value_purple'
    );
  });

  it('retains colors bound to different DOM witnesses', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const id = '/project/src/button.gss';
    compiler.replaceStylesheet({ id, source: '.button { display: block; }' });

    const replacement = compiler.replaceStylesheet({
      id,
      source: `
        .root:hover .button { color: red; }
        .root .button:focus { color: blue; }
      `
    });

    expect(replacement).toMatchObject({
      committed: true,
      generation: 2,
      diagnostics: []
    });
    expect(compiler.finalize().manifest.rules.map((r) => r.value)).toEqual(['red', 'blue']);
  });

  it('combines an ARIA condition with a sibling runtime relation', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/field.gss',
      source: '.input[aria-invalid="true"] + .hint { color: red; }'
    });

    const sourceMarker =
      'gss-c--module_src_2f_field_2e_gss--relation_adjacent--condition_attribute_3a_aria_2d_invalid_3d_true--position_0--path_input--target_input_2f_hint';
    const targetMarker =
      'gss-t--module_src_2f_field_2e_gss--relation_adjacent--condition_attribute_3a_aria_2d_invalid_3d_true--source_input--target_input_2f_hint';
    expect(replacement.diagnostics).toEqual([]);
    expect(compiler.finalize().css).toBe(
      `.${sourceMarker}[aria-invalid="true"] + .${targetMarker} {\n  color: red;\n}`
    );
  });

  it('plans an ancestor ARIA condition as a source-target contextual atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/disclosure.gss',
      source: '.group[aria-expanded="true"] .item { color: red; }'
    });

    const sourceMarker =
      'gss-c--module_src_2f_disclosure_2e_gss--relation_descendant--condition_attribute_3a_aria_2d_expanded_3d_true--position_0--path_group--target_group_2f_item';
    const targetMarker =
      'gss-t--module_src_2f_disclosure_2e_gss--relation_descendant--condition_attribute_3a_aria_2d_expanded_3d_true--source_group--target_group_2f_item';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports.group?.selfClassName).toBe(sourceMarker);
    expect(replacement.module?.scopeSchema.exports.group?.targets.item?.selfClassName).toBe(
      targetMarker
    );
    expect(compiler.finalize().css).toBe(
      `.${sourceMarker}[aria-expanded="true"] .${targetMarker} {\n  color: red;\n}`
    );
  });

  it.each([
    ['data-variant', 'primary'],
    ['aria-selected', 'true']
  ])('plans the current-element [%s="%s"] condition', (attribute, value) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: `.control[${attribute}="${value}"] { color: red; }`
    });

    expect(replacement.diagnostics).toEqual([]);
    const className = replacement.module?.scopeSchema.exports.control?.selfClassName;
    expect(className).toContain(
      `--state_attribute_3a_${attribute.replace('-', '_2d_')}_3d_${value}--`
    );
    expect(compiler.finalize().css).toBe(
      `.${className}[${attribute}="${value}"] {\n  color: red;\n}`
    );
  });

  it('combines a source state with a runtime relation', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/field.gss',
      source: '.field:focus-within > .hint { color: red; }'
    });

    const sourceMarker =
      'gss-c--module_src_2f_field_2e_gss--relation_child--state_focus_2d_within--position_0--path_field--target_field_2f_hint';
    const targetMarker =
      'gss-t--module_src_2f_field_2e_gss--relation_child--state_focus_2d_within--source_field--target_field_2f_hint';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports.field?.selfClassName).toBe(sourceMarker);
    expect(replacement.module?.scopeSchema.exports.field?.targets.hint?.selfClassName).toBe(
      targetMarker
    );
    expect(compiler.finalize().css).toBe(
      `.${sourceMarker}:focus-within > .${targetMarker} {\n  color: red;\n}`
    );
  });

  it.each([
    ['focus', 'focus'],
    ['focus-visible', 'focus_2d_visible'],
    ['focus-within', 'focus_2d_within'],
    ['active', 'active'],
    ['disabled', 'disabled'],
    ['checked', 'checked']
  ])('plans the supported current-element :%s state', (state, encodedState) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/control.gss',
      source: `.control:${state} { color: red; }`
    });

    const className = `gss-a--layer_unlayered--condition_base--state_${encodedState}--property_color--value_red--importance_normal`;
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports.control?.selfClassName).toBe(className);
    expect(compiler.finalize().css).toBe(`.${className}:${state} {\n  color: red;\n}`);
  });

  it('atomizes arbitrary future or unregistered pseudo states cleanly without blocking', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    expect(
      compiler.replaceStylesheet({
        id: '/project/src/link.gss',
        source: '.link:unsupported-state { color: red; }'
      })
    ).toMatchObject({
      committed: true,
      generation: 1,
      diagnostics: []
    });
    expect(compiler.finalize().css).toContain(':unsupported-state {\n  color: red;\n}');
  });

  it('plans an ancestor hover as a source-target contextual atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: '.father:hover .son { color: red; }'
    });

    const sourceMarker =
      'gss-c--module_src_2f_family_2e_gss--relation_descendant--state_hover--position_0--path_father--target_father_2f_son';
    const targetMarker =
      'gss-t--module_src_2f_family_2e_gss--relation_descendant--state_hover--source_father--target_father_2f_son';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      father: {
        selfClassName: sourceMarker,
        targets: {
          son: { selfClassName: targetMarker, targets: {} }
        }
      }
    });
    expect(compiler.finalize().css).toBe(
      `.${sourceMarker}:hover .${targetMarker} {\n  color: red;\n}`
    );
  });

  it('plans a current-element hover declaration as a state atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '.button { color: green; } .button:hover { color: red; }'
    });

    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports.button?.selfClassName).toBe(
      `${hoverColorRedClass}--rank_2--order_2 ${colorGreenClass}`
    );
    expect(compiler.finalize().css).toContain(
      `.${hoverColorRedClass}--rank_2--order_2:hover {\n  color: red;\n}`
    );
  });

  it('lowers an ownership prefix before a runtime-relation suffix', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/grid.gss',
      source: '.panel .row > .cell { color: red; }'
    });

    const sourceMarker = 'gss-s--module_src_2f_grid_2e_gss--path_panel_2f_row';
    const targetMarker =
      'gss-t--module_src_2f_grid_2e_gss--relation_child--source_panel_2f_row--target_panel_2f_row_2f_cell';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      panel: {
        selfClassName: '',
        targets: {
          row: {
            selfClassName: sourceMarker,
            targets: {
              cell: { selfClassName: targetMarker, targets: {} }
            }
          }
        }
      }
    });
    expect(compiler.finalize().css).toBe(
      `.${sourceMarker}.${sourceMarker} > .${targetMarker} {\n  color: red;\n}`
    );
  });

  it('retains a root general-sibling runtime relation and ownership suffix', () => {
    const sources = [
      '.input ~ .label .icon { color: red; } .input ~ .label .icon { background-color: blue; }',
      '.input ~ .label .icon { background-color: blue; } .input ~ .label .icon { color: red; }'
    ];
    const results = sources.map((source) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({ id: '/project/src/general.gss', source });
      return { replacement, css: compiler.finalize().css };
    });
    const sourceMarker = 'gss-s--module_src_2f_general_2e_gss--path_input';
    const contextMarker =
      'gss-c--module_src_2f_general_2e_gss--relation_general_2d_sibling_2f_descendant--position_1--path_input_2f_label--target_input_2f_label_2f_icon';
    const targetMarker =
      'gss-t--module_src_2f_general_2e_gss--relation_general_2d_sibling_2f_descendant--source_input--target_input_2f_label_2f_icon';
    const selector = `.${sourceMarker} ~ .${contextMarker} .${targetMarker}`;
    const expectedSchema = {
      input: {
        selfClassName: sourceMarker,
        targets: {
          label: {
            selfClassName: contextMarker,
            targets: { icon: { selfClassName: targetMarker, targets: {} } }
          }
        }
      }
    };
    const expectedCss = `${selector} {\n  color: red;\n}\n\n${selector} {\n  background-color: blue;\n}`;
    for (const { replacement, css } of results) {
      expect(replacement.diagnostics).toEqual([]);
      expect(replacement.module?.scopeSchema.exports).toEqual(expectedSchema);
      expect(css).toBe(expectedCss);
    }
    expect(results[0]?.css).toBe(results[1]?.css);
  });

  it('retains a leading ownership prefix around an adjacent runtime relation and suffix', () => {
    const sources = [
      '.root .input + .label .icon { color: red; } .root .input + .label .icon { background-color: blue; }',
      '.root .input + .label .icon { background-color: blue; } .root .input + .label .icon { color: red; }'
    ];
    const results = sources.map((source) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: '/project/src/prefix.gss',
        source
      });
      return { replacement, css: compiler.finalize().css };
    });

    const sourceMarker = 'gss-s--module_src_2f_prefix_2e_gss--path_root_2f_input';
    const contextMarker =
      'gss-c--module_src_2f_prefix_2e_gss--relation_adjacent_2f_descendant--position_1--path_root_2f_input_2f_label--target_root_2f_input_2f_label_2f_icon';
    const targetMarker =
      'gss-t--module_src_2f_prefix_2e_gss--relation_adjacent_2f_descendant--source_root_2f_input--target_root_2f_input_2f_label_2f_icon';
    const selector = `.${sourceMarker}.${sourceMarker} + .${contextMarker} .${targetMarker}`;
    const expectedSchema = {
      root: {
        selfClassName: '',
        targets: {
          input: {
            selfClassName: sourceMarker,
            targets: {
              label: {
                selfClassName: contextMarker,
                targets: { icon: { selfClassName: targetMarker, targets: {} } }
              }
            }
          }
        }
      }
    };

    const expectedCss = `${selector} {\n  color: red;\n}\n\n${selector} {\n  background-color: blue;\n}`;
    for (const { replacement, css } of results) {
      expect(replacement.diagnostics).toEqual([]);
      expect(replacement.module?.scopeSchema.exports).toEqual(expectedSchema);
      expect(css).toBe(expectedCss);
    }
    expect(results[0]?.css).toBe(results[1]?.css);
  });

  it('retains a leading ownership prefix around a general-sibling runtime relation and suffix', () => {
    const sources = [
      '.root .input ~ .label .icon { color: red; } .root .input ~ .label .icon { background-color: blue; }',
      '.root .input ~ .label .icon { background-color: blue; } .root .input ~ .label .icon { color: red; }'
    ];
    const results = sources.map((source) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({ id: '/project/src/prefix-gs.gss', source });
      return { replacement, css: compiler.finalize().css };
    });
    const sourceMarker = 'gss-s--module_src_2f_prefix_2d_gs_2e_gss--path_root_2f_input';
    const contextMarker =
      'gss-c--module_src_2f_prefix_2d_gs_2e_gss--relation_general_2d_sibling_2f_descendant--position_1--path_root_2f_input_2f_label--target_root_2f_input_2f_label_2f_icon';
    const targetMarker =
      'gss-t--module_src_2f_prefix_2d_gs_2e_gss--relation_general_2d_sibling_2f_descendant--source_root_2f_input--target_root_2f_input_2f_label_2f_icon';
    const selector = `.${sourceMarker}.${sourceMarker} ~ .${contextMarker} .${targetMarker}`;
    const expectedSchema = {
      root: {
        selfClassName: '',
        targets: {
          input: {
            selfClassName: sourceMarker,
            targets: {
              label: {
                selfClassName: contextMarker,
                targets: { icon: { selfClassName: targetMarker, targets: {} } }
              }
            }
          }
        }
      }
    };
    const expectedCss = `${selector} {\n  color: red;\n}\n\n${selector} {\n  background-color: blue;\n}`;
    for (const { replacement, css } of results) {
      expect(replacement.diagnostics).toEqual([]);
      expect(replacement.module?.scopeSchema.exports).toEqual(expectedSchema);
      expect(css).toBe(expectedCss);
    }
    expect(results[0]?.css).toBe(results[1]?.css);
  });

  it('retains one descendant ownership suffix after a child runtime relation', () => {
    const sources = [
      '.input > .label .icon { color: red; } .input > .label .icon { background-color: blue; }',
      '.input > .label .icon { background-color: blue; } .input > .label .icon { color: red; }'
    ];
    const results = sources.map((source) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({ id: '/project/src/child.gss', source });
      return { replacement, css: compiler.finalize().css };
    });

    const sourceMarker = 'gss-s--module_src_2f_child_2e_gss--path_input';
    const contextMarker =
      'gss-c--module_src_2f_child_2e_gss--relation_child_2f_descendant--position_1--path_input_2f_label--target_input_2f_label_2f_icon';
    const targetMarker =
      'gss-t--module_src_2f_child_2e_gss--relation_child_2f_descendant--source_input--target_input_2f_label_2f_icon';
    const selector = `.${sourceMarker} > .${contextMarker} .${targetMarker}`;
    const expectedSchema = {
      input: {
        selfClassName: sourceMarker,
        targets: {
          label: {
            selfClassName: contextMarker,
            targets: { icon: { selfClassName: targetMarker, targets: {} } }
          }
        }
      }
    };
    const expectedCss = `${selector} {\n  color: red;\n}\n\n${selector} {\n  background-color: blue;\n}`;
    for (const { replacement, css } of results) {
      expect(replacement.diagnostics).toEqual([]);
      expect(replacement.module?.scopeSchema.exports).toEqual(expectedSchema);
      expect(css).toBe(expectedCss);
    }
    expect(results[0]?.css).toBe(results[1]?.css);
  });

  it('retains a leading ownership prefix around a child runtime relation and suffix', () => {
    const sources = [
      '.root .input > .label .icon { color: red; } .root .input > .label .icon { background-color: blue; }',
      '.root .input > .label .icon { background-color: blue; } .root .input > .label .icon { color: red; }'
    ];
    const results = sources.map((source) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: '/project/src/child-prefix.gss',
        source
      });
      return { replacement, css: compiler.finalize().css };
    });
    const sourceMarker = 'gss-s--module_src_2f_child_2d_prefix_2e_gss--path_root_2f_input';
    const contextMarker =
      'gss-c--module_src_2f_child_2d_prefix_2e_gss--relation_child_2f_descendant--position_1--path_root_2f_input_2f_label--target_root_2f_input_2f_label_2f_icon';
    const targetMarker =
      'gss-t--module_src_2f_child_2d_prefix_2e_gss--relation_child_2f_descendant--source_root_2f_input--target_root_2f_input_2f_label_2f_icon';
    const selector = `.${sourceMarker}.${sourceMarker} > .${contextMarker} .${targetMarker}`;
    const expectedSchema = {
      root: {
        selfClassName: '',
        targets: {
          input: {
            selfClassName: sourceMarker,
            targets: {
              label: {
                selfClassName: contextMarker,
                targets: { icon: { selfClassName: targetMarker, targets: {} } }
              }
            }
          }
        }
      }
    };
    const expectedCss = `${selector} {\n  color: red;\n}\n\n${selector} {\n  background-color: blue;\n}`;
    for (const { replacement, css } of results) {
      expect(replacement.diagnostics).toEqual([]);
      expect(replacement.module?.scopeSchema.exports).toEqual(expectedSchema);
      expect(css).toBe(expectedCss);
    }
    expect(results[0]?.css).toBe(results[1]?.css);
  });

  it('preserves native child relation interleavings', () => {
    const sources = [
      '.input > .label > .icon .leaf { color: red; }',
      '.input > .label .badge > .icon { color: red; }',
      '.root .input > .label > .icon { color: red; }'
    ];
    for (const source of sources) {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: '/project/src/child-invalid.gss',
        source
      });
      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      expect(compiler.finalize().css).toContain('color: red;');
    }
  });

  it('retains one descendant ownership suffix after an adjacent runtime relation', () => {
    const sources = [
      '.input + .label .icon { color: red; } .input + .label .icon { background-color: blue; }',
      '.input + .label .icon { background-color: blue; } .input + .label .icon { color: red; }'
    ];
    const results = sources.map((source) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: '/project/src/field.gss',
        source
      });
      return { replacement, css: compiler.finalize().css };
    });

    const sourceMarker = 'gss-s--module_src_2f_field_2e_gss--path_input';
    const contextMarker =
      'gss-c--module_src_2f_field_2e_gss--relation_adjacent_2f_descendant--position_1--path_input_2f_label--target_input_2f_label_2f_icon';
    const targetMarker =
      'gss-t--module_src_2f_field_2e_gss--relation_adjacent_2f_descendant--source_input--target_input_2f_label_2f_icon';
    const selector = `.${sourceMarker} + .${contextMarker} .${targetMarker}`;
    const expectedSchema = {
      input: {
        selfClassName: sourceMarker,
        targets: {
          label: {
            selfClassName: contextMarker,
            targets: { icon: { selfClassName: targetMarker, targets: {} } }
          }
        }
      }
    };

    const expectedCss = `${selector} {\n  color: red;\n}\n\n${selector} {\n  background-color: blue;\n}`;
    for (const { replacement, css } of results) {
      expect(replacement.diagnostics).toEqual([]);
      expect(replacement.module?.scopeSchema.exports).toEqual(expectedSchema);
      expect(css).toBe(expectedCss);
    }
    expect(results[0]?.css).toBe(results[1]?.css);
  });

  it('retains multiple ownership-descendant edges after one adjacent runtime relation', () => {
    const sources = [
      '.input + .label .icon .badge { color: red; } .input + .label .icon .badge { background-color: blue; }',
      '.input + .label .icon .badge { background-color: blue; } .input + .label .icon .badge { color: red; }'
    ];
    const results = sources.map((source) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: '/project/src/field.gss',
        source
      });
      return { replacement, css: compiler.finalize().css };
    });

    const sourceMarker = 'gss-s--module_src_2f_field_2e_gss--path_input';
    const labelMarker =
      'gss-c--module_src_2f_field_2e_gss--relation_adjacent_2f_descendant_2f_descendant--position_1--path_input_2f_label--target_input_2f_label_2f_icon_2f_badge';
    const iconMarker =
      'gss-c--module_src_2f_field_2e_gss--relation_adjacent_2f_descendant_2f_descendant--position_2--path_input_2f_label_2f_icon--target_input_2f_label_2f_icon_2f_badge';
    const badgeMarker =
      'gss-t--module_src_2f_field_2e_gss--relation_adjacent_2f_descendant_2f_descendant--source_input--target_input_2f_label_2f_icon_2f_badge';
    const selector = `.${sourceMarker} + .${labelMarker} .${iconMarker} .${badgeMarker}`;
    const expectedSchema = {
      input: {
        selfClassName: sourceMarker,
        targets: {
          label: {
            selfClassName: labelMarker,
            targets: {
              icon: {
                selfClassName: iconMarker,
                targets: { badge: { selfClassName: badgeMarker, targets: {} } }
              }
            }
          }
        }
      }
    };

    const expectedCss = `${selector} {\n  color: red;\n}\n\n${selector} {\n  background-color: blue;\n}`;
    for (const { replacement, css } of results) {
      expect(replacement.diagnostics).toEqual([]);
      expect(replacement.module?.scopeSchema.exports).toEqual(expectedSchema);
      expect(css).toBe(expectedCss);
    }
    expect(results[0]?.css).toBe(results[1]?.css);
  });

  it('preserves multiple native runtime relations', () => {
    const sources = [
      '.input + .label .icon + .badge { color: red; }',
      '.input + .label .icon > .badge { color: red; }',
      '.root .input + .label .icon + .badge { color: red; }',
      '.root .input + .label .icon > .badge { color: red; }',
      '.input ~ .label .icon + .badge { color: red; }'
    ];
    for (const source of sources) {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: '/project/src/field.gss',
        source
      });

      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      expect(compiler.finalize().css).toContain('color: red;');
    }
  });

  it('emits a general-sibling contextual atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/field.gss',
      source: '.label ~ .help { color: red; }'
    });

    const sourceMarker = 'gss-s--module_src_2f_field_2e_gss--path_label';
    const targetMarker =
      'gss-t--module_src_2f_field_2e_gss--relation_general_2d_sibling--source_label--target_label_2f_help';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports.label?.targets.help?.selfClassName).toBe(
      targetMarker
    );
    expect(compiler.finalize().css).toBe(`.${sourceMarker} ~ .${targetMarker} {\n  color: red;\n}`);
  });

  it('emits an adjacent-sibling contextual atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/field.gss',
      source: '.label + .input { color: red; }'
    });

    const sourceMarker = 'gss-s--module_src_2f_field_2e_gss--path_label';
    const targetMarker =
      'gss-t--module_src_2f_field_2e_gss--relation_adjacent--source_label--target_label_2f_input';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      label: {
        selfClassName: sourceMarker,
        targets: {
          input: { selfClassName: targetMarker, targets: {} }
        }
      }
    });
    expect(compiler.finalize().css).toBe(`.${sourceMarker} + .${targetMarker} {\n  color: red;\n}`);
  });

  it('preserves every edge in a multi-level direct-child relation', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: '.grand > .father > .son { color: red; }'
    });

    const sourceMarker = 'gss-s--module_src_2f_family_2e_gss--path_grand';
    const middleMarker =
      'gss-c--module_src_2f_family_2e_gss--relation_child_2f_child--position_1--path_grand_2f_father--target_grand_2f_father_2f_son';
    const targetMarker =
      'gss-t--module_src_2f_family_2e_gss--relation_child_2f_child--source_grand--target_grand_2f_father_2f_son';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      grand: {
        selfClassName: sourceMarker,
        targets: {
          father: {
            selfClassName: middleMarker,
            targets: {
              son: { selfClassName: targetMarker, targets: {} }
            }
          }
        }
      }
    });
    expect(compiler.finalize().css).toBe(
      `.${sourceMarker} > .${middleMarker} > .${targetMarker} {\n  color: red;\n}`
    );
  });

  it('emits source and target markers for a direct-child contextual atom', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: '.father > .son { color: red; }'
    });

    const sourceMarker = 'gss-s--module_src_2f_family_2e_gss--path_father';
    const targetMarker =
      'gss-t--module_src_2f_family_2e_gss--relation_child--source_father--target_father_2f_son';
    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      father: {
        selfClassName: sourceMarker,
        targets: {
          son: {
            selfClassName: targetMarker,
            targets: {}
          }
        }
      }
    });
    expect(compiler.finalize()).toMatchObject({
      css: `.${sourceMarker} > .${targetMarker} {\n  color: red;\n}`,
      manifest: {
        rules: [
          {
            kind: 'contextual-atom',
            selector: `.${sourceMarker} > .${targetMarker}`,
            property: 'color',
            value: 'red'
          }
        ]
      }
    });
  });

  it('normalizes standard CSS nesting before building target paths', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: `
        .father {
          display: block;

          .son {
            color: red;
          }
        }
      `
    });

    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      father: {
        selfClassName: displayBlockClass,
        targets: {
          son: {
            selfClassName: deepRedClass,
            targets: {}
          }
        }
      }
    });
  });

  it('accumulates general path declarations and keeps only the target winner', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: `
        .icon { display: inline-block; color: green; }
        .father .icon { color: red; }
        .father .son .icon { color: blue; font-size: 16px; }
      `
    });

    const exports = replacement.module?.scopeSchema.exports;
    if (!exports) {
      throw new Error('Expected compiled scope exports.');
    }
    expect(exports.icon?.selfClassName).toBe(`${colorGreenClass} ${displayInlineBlockClass}`);
    expect(exports.father?.targets.icon?.selfClassName).toBe(
      `${displayInlineBlockClass} ${deepRedClass}--rank_2--order_2`
    );
    expect(exports.father?.targets.son?.targets.icon?.selfClassName).toBe(
      `${displayInlineBlockClass} ${tripleBlueClass}--rank_3--order_3 ${tripleFontSize16Class}`
    );
  });

  it('normalizes a selector list into independent scope branches', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/actions.gss',
      source: '.button, .link { color: red; }'
    });

    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      button: { selfClassName: colorRedClass, targets: {} },
      link: { selfClassName: colorRedClass, targets: {} }
    });
    expect(compiler.finalize()).toMatchObject({
      report: { modules: 1, rules: 1 },
      manifest: {
        rules: [{ sources: ['src/actions.gss'] }]
      }
    });
  });

  it('builds a nested scope for an owned descendant target', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/family.gss',
      source: '.father { display: block; } .father .son { color: red; }'
    });

    expect(replacement.diagnostics).toEqual([]);
    expect(replacement.module?.scopeSchema.exports).toEqual({
      father: {
        selfClassName: displayBlockClass,
        targets: {
          son: {
            selfClassName: deepRedClass,
            targets: {}
          }
        }
      }
    });
    expect(replacement.module?.moduleCode).toBe(
      `const father = { $class: "${displayBlockClass}", "son": { $class: "${deepRedClass}" } };\n` +
        'export default { father };\n'
    );
  });

  it('merges separate rules that contribute different declarations to one scope', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });

    const replacement = compiler.replaceStylesheet({
      id: '/project/src/button.gss',
      source: '.button { color: red; } .button { display: block; }'
    });

    expect(replacement.module?.scopeSchema.exports.button).toEqual({
      selfClassName: `${colorRedClass} ${displayBlockClass}`,
      targets: {}
    });
    expect(compiler.finalize().css).toBe(
      `.${colorRedClass} {\n  color: red;\n}\n\n` + `.${displayBlockClass} {\n  display: block;\n}`
    );
  });
});
