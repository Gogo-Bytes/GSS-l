import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import { createGssCompilerSession } from '../src/index.js';

const id = '/project/card.gss';
const oldSafari = [{ safari: '6.0' }];

describe('host-resolved compatibility targets', () => {
  it('compiles logical, physical and compatibility declarations cleanly together in V2', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const result = session.replaceStylesheet({
      id,
      source: '.card { margin-left: 2px; margin-inline-start: 1px; flex-direction: column; }'
    });
    expect(result).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic' }
    });
    expect(session.finalize().css).toContain('-webkit-box-orient: vertical;');
  });

  it('keeps a transformed declaration sequence in one semantic atom', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    expect(session.replaceStylesheet({ id, source: '.card { display: flex; }' })).toMatchObject({
      committed: true,
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    const snapshot = session.finalize();
    expect(snapshot.css).toContain(
      '{\n  display: -webkit-box;\n  display: -webkit-flex;\n  display: flex;\n}'
    );
    expect(snapshot.manifest.rules).toHaveLength(1);
    expect(snapshot.manifest.rules[0]).toMatchObject({ property: 'display', value: 'flex' });
    expect(session.replaceStylesheet({ id, source: '.card { display: flex; }' }).committed).toBe(
      true
    );
    expect(session.finalize().css).toBe(snapshot.css);
  });

  it('keeps generated physical declarations together on the selected deep scope', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const source = '.panel .card{flex-direction:column!important}';
    expect(session.replaceStylesheet({ id, source })).toMatchObject({
      committed: true,
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    const css = session.finalize().css;
    expect(css).toContain(
      '-webkit-box-orient: vertical !important;\n  -webkit-box-direction: normal !important;\n  -webkit-flex-direction: column !important;\n  flex-direction: column !important;'
    );
    expect(
      session.replaceStylesheet({ id, source: '.panel:hover .card{flex-direction:column}' })
    ).toMatchObject({ committed: true, diagnostics: [], module: { compilationMode: 'atomic' } });
    const strict = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari,
      atomizationFallback: 'error'
    });
    expect(strict.replaceStylesheet({ id, source })).toMatchObject({
      committed: true,
      diagnostics: []
    });
  });

  it('atomizes legacy underscore-hack output cleanly during physical declaration rereading', () => {
    for (const target of [false, true]) {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
      });
      expect(
        session.replaceStylesheet({ id, source: String.raw`.card{_opac\69ty:.4}` }).module
          ?.compilationMode
      ).toBe('atomic');
      expect(session.finalize().css).toContain(
        target ? '\n  opacity: .4;' : String.raw`_opac\69ty: .4;`
      );
    }
  });

  it('keeps the escaped final space that a host stage generates from a hex escape', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: [{ chrome: '120' }, { chrome: '120' }]
    });
    const value = String.raw`slot\20`;
    expect(
      session.replaceStylesheet({ id, source: `.card{grid-column-start:${value}!important}` })
    ).toMatchObject({ committed: true, module: { compilationMode: 'atomic' } });
    const last = session.finalize();
    expect(last.manifest.rules).toMatchObject([
      { property: 'grid-column-start', value, important: true }
    ]);
    expect(last.css).toContain(String.raw`grid-column-start: slot\  !important;`);
    expect(session.replaceStylesheet({ id, source: '.card{' }).committed).toBe(false);
    expect(session.finalize()).toEqual(last);
  });

  it('uses the supplied modern target for the bounded result', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: [{ safari: '17.0' }]
    });
    expect(session.replaceStylesheet({ id, source: '.card { display: flex; }' }).committed).toBe(
      true
    );
    expect(session.finalize().css).toContain('display: flex;');
    expect(session.finalize().css).not.toContain('display: -webkit-');
  });

  it.each([
    [{ chrome: '40.0' }, 'display: flex;'],
    [{ firefox: '30.0' }, 'display: flex;'],
    [{ ios_saf: '9.0' }, 'display: flex;']
  ])(
    'supports the bounded host target families without ambient discovery: %j',
    (target, expected) => {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        compatibilityTargetStages: [target]
      });
      expect(session.replaceStylesheet({ id, source: '.card { display: flex; }' })).toMatchObject({
        committed: true,
        module: { compilationMode: 'atomic' }
      });
      expect(session.finalize().css).toContain(expected);
    }
  );

  it('keeps important physical alternatives together and leaves authored identity semantic', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    expect(
      session.replaceStylesheet({ id, source: '.card { display: flex !important; }' }).committed
    ).toBe(true);
    expect(session.finalize().css).toContain(
      'display: -webkit-box !important;\n  display: -webkit-flex !important;\n  display: flex !important;'
    );
    expect(session.finalize().manifest.rules).toMatchObject([
      { property: 'display', value: 'flex', important: true }
    ]);
  });

  it('keeps target-generated value fallbacks together without making their values separate atoms', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    expect(
      session.replaceStylesheet({ id, source: '.card { background: linear-gradient(red, blue); }' })
        .committed
    ).toBe(true);
    const snapshot = session.finalize();
    expect(snapshot.manifest.rules).toHaveLength(1);
    expect(snapshot.manifest.rules[0]).toMatchObject({
      property: 'background',
      value: 'linear-gradient(red, blue)'
    });
    expect(snapshot.css).toContain('background: -webkit-gradient(');
    expect(snapshot.css).toContain('background: -webkit-linear-gradient(');
    expect(snapshot.css).toContain('background: linear-gradient(');
  });

  it('keeps each media/layer compatibility sequence inside its authored context', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari,
      layers: ['base', 'components'],
      conditions: { media: ['(min-width: 600px)'] }
    });
    expect(
      session.replaceStylesheet({
        id: '/project/a.gss',
        source: [
          '@layer base { .card { display: flex; } }',
          '@media (min-width: 600px) { @layer components { .card { display: flex !important; } } }'
        ].join('\n')
      })
    ).toMatchObject({ committed: true, module: { compilationMode: 'atomic' } });
    expect(
      session.replaceStylesheet({ id: '/project/b.gss', source: '.other { color: red; }' })
    ).toMatchObject({ committed: true, module: { compilationMode: 'atomic' } });
    const snapshot = session.finalize();
    expect(snapshot.manifest.rules.filter((rule) => rule.property === 'display')).toEqual([
      expect.objectContaining({ value: 'flex', important: false, sources: ['a.gss'] }),
      expect.objectContaining({ value: 'flex', important: true, sources: ['a.gss'] })
    ]);
    const sequences: { declarations: string[]; context: string[] }[] = [];
    postcss.parse(snapshot.css).walkRules((rule) => {
      const declarations: string[] = [];
      rule.walkDecls('display', (declaration) => {
        declarations.push(`${declaration.value}${declaration.important ? ' !important' : ''}`);
      });
      if (!declarations.length) {
        return;
      }
      const context: string[] = [];
      let parent = rule.parent;
      while (parent?.type === 'atrule') {
        context.unshift(`@${parent.name} ${parent.params}`);
        parent = parent.parent;
      }
      sequences.push({ declarations, context });
    });
    expect(sequences).toEqual([
      { declarations: ['-webkit-box', '-webkit-flex', 'flex'], context: ['@layer base'] },
      {
        declarations: ['-webkit-box !important', '-webkit-flex !important', 'flex !important'],
        context: ['@layer components', '@media (min-width: 600px)']
      }
    ]);
    expect(snapshot.css).toContain('color: red;');
    session.invalidate('/project/a.gss');
    const remaining = session.finalize();
    expect(remaining.css).not.toContain('display:');
    expect(remaining.manifest.rules).toEqual([
      expect.objectContaining({ sources: ['b.gss'], property: 'color' })
    ]);
  });

  it('atomizes vendor compatibility sequences directly across multi-Module census without preserved fallback', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    expect(
      session.replaceStylesheet({
        id: '/project/fallback.gss',
        source: '.card { flex-direction: column; color: red; }'
      })
    ).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    expect(
      session.replaceStylesheet({ id: '/project/atomic.gss', source: '.card { color: blue; }' })
    ).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic' }
    });
    const snapshot = session.finalize();
    expect(snapshot.manifest.moduleDetails).toEqual([
      expect.objectContaining({ id: 'atomic.gss', compilationMode: 'atomic' }),
      expect.objectContaining({ id: 'fallback.gss', compilationMode: 'atomic' })
    ]);
    expect(snapshot.css).toContain('-webkit-box-orient: vertical;');
    expect(snapshot.css).toContain('-webkit-flex-direction: column;');
    expect(snapshot.css).toContain('flex-direction: column;');
  });

  it('keeps same-node class references distinct on a compatibility-expanded atomic declaration sequence', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const source = String.raw`.button.ac\74 ive.active { flex-direction: column; }`;
    const result = session.replaceStylesheet({ id, source });
    expect(result).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    const scopes = result.module!.scopeSchema.exports;
    expect(Object.keys(scopes).sort()).toEqual(['active', 'button']);
    const button = scopes.button!.selfClassName,
      active = scopes.active!.selfClassName;
    expect(button).not.toBe(active);
    expect(scopes.button!.targets).toEqual({});
    expect(session.finalize().css).toContain('-webkit-box-orient: vertical;');
  });

  it('retains transformed atomic compatibility declarations alongside bound Assets', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const result = session.replaceStylesheet({
      id,
      source: '.card { flex-direction: column; background-image: url("./a.svg"); }',
      assetReferences: [{ kind: 'asset', url: './a.svg', identity: 'asset-a' }]
    });
    expect(result).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic', fallbackReasons: [] }
    });
    const snapshot = session.finalize({
      resolveAssetUrl: (identity) => {
        expect(identity).toBe('asset-a');
        return '/assets/asset-a.svg';
      }
    });
    expect(snapshot.css).toContain('-webkit-flex-direction: column;');
    expect(snapshot.css).toContain('url("/assets/asset-a.svg")');
  });

  it.each([
    '.editor:has(:global(.external)) { flex-direction: column; }',
    '.editor:not(:global(.external)) { flex-direction: column; }'
  ])(
    'atomizes global functional selectors with compatibility sequences cleanly: %s',
    (selectorSource) => {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        compatibilityTargetStages: oldSafari
      });
      expect(session.replaceStylesheet({ id, source: selectorSource })).toMatchObject({
        committed: true,
        diagnostics: [],
        module: { compilationMode: 'atomic' }
      });
      expect(session.finalize().css).toContain('-webkit-box-orient: vertical;');
    }
  );

  it('atomizes multi-property compatibility sequences in strict mode cleanly', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari,
      atomizationFallback: 'error'
    });
    expect(
      session.replaceStylesheet({ id, source: '.card { flex-direction: column; }' })
    ).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic' }
    });
  });

  it('snapshots ordered host stages and never follows a later caller mutation', () => {
    const stages = [{ safari: '17.0' }, { safari: '6.0' }];
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: stages
    });
    stages[1]!.safari = '17.0';
    expect(session.replaceStylesheet({ id, source: '.card { display: flex; }' }).committed).toBe(
      true
    );
    expect(session.finalize().css).toContain('display: -webkit-box;');
  });

  it.each([[{ opera: '80.0' }], [{}], [{ safari: '256.0' }]])(
    'rejects unsupported or out-of-range host targets transactionally: %j',
    (target) => {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        compatibilityTargetStages: [target]
      });
      expect(session.replaceStylesheet({ id, source: '.card { display: flex; }' })).toMatchObject({
        committed: false,
        generation: 0,
        diagnostics: [{ code: 'GSS1403', reason: 'invalid-compatibility-target' }]
      });
      expect(session.finalize().css).toBe('');
    }
  );

  it('retains bound Asset identity through target transformation and final URL rendering', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const result = session.replaceStylesheet({
      id,
      source: '.card { background-image: url("./a.svg"); }',
      assetReferences: [{ kind: 'asset', url: './a.svg', identity: 'asset-a' }]
    });
    expect(result).toMatchObject({
      committed: true,
      module: { compilationMode: 'atomic', dependencies: [{ kind: 'asset', url: './a.svg' }] }
    });
    const first = session.finalize({
      resolveAssetUrl: (identity) => {
        expect(identity).toBe('asset-a');
        return '/assets/one.svg';
      }
    });
    const second = session.finalize({
      resolveAssetUrl: (identity) => {
        expect(identity).toBe('asset-a');
        return '/assets/two.svg';
      }
    });
    expect(first.css).toContain('url("/assets/one.svg")');
    expect(second.css).toContain('url("/assets/two.svg")');
    expect(
      first.manifest.rules.map(({ className, selector, property, sources }) => ({
        className,
        selector,
        property,
        sources
      }))
    ).toEqual(
      second.manifest.rules.map(({ className, selector, property, sources }) => ({
        className,
        selector,
        property,
        sources
      }))
    );
    expect(first.css).not.toContain('./a.svg');
  });

  it('preserves target-expanded keyframe resources and their references', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const result = session.replaceStylesheet({
      id,
      source: '@keyframes move { to { opacity: 1; } } .card { animation-name: move; }'
    });
    expect(result).toMatchObject({ committed: true });
    const css = session.finalize().css;
    expect(css).toContain('@-webkit-keyframes move {');
    expect(css).toContain('@keyframes move {');
    expect(css).toContain('-webkit-animation-name: move;');
    expect(css).toContain('\n  animation-name: move;');
    expect(session.finalize().manifest.resources).toHaveLength(1);
  });

  it('keeps prefixed resource pairs stable across ordered host stages', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: [{ safari: '17.0' }, { safari: '6.0' }]
    });
    const result = session.replaceStylesheet({
      id,
      source: '@keyframes move { to { opacity: 1; } } .card { animation-name: move; }'
    });
    expect(result.committed).toBe(true);
    const css = session.finalize().css;
    expect(css).toContain('@-webkit-keyframes');
    expect(css).toContain('@keyframes');
  });

  it.each(['asset-a', 'asset-b'])(
    'checks keyframe names independently of bound Asset %s',
    (asset) => {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        compatibilityTargetStages: oldSafari
      });
      const put = (file: string, name: string, identity: string) =>
        session.replaceStylesheet({
          id: `/project/${file}.gss`,
          source: `@keyframes ${name} { to { background-image: url(dot.svg); } } .card { animation-name: ${name}; }`,
          assetReferences: [{ kind: 'asset', url: 'dot.svg', identity }]
        });
      const finish = () => session.finalize({ resolveAssetUrl: (id) => `/assets/${id}.svg` });
      expect(put('a', 'move', 'asset-a').committed).toBe(true);
      const before = finish();
      expect(put('b', 'move', asset)).toMatchObject({
        committed: false,
        diagnostics: [{ code: 'GSS1301' }]
      });
      expect(finish()).toEqual(before);
      expect(put('b', 'spin', asset).committed).toBe(true);
      const { css, manifest } = finish();
      expect(css).toContain('url("/assets/asset-a.svg")');
      expect(css).toContain(`url("/assets/${asset}.svg")`);
      expect(css).toContain('-webkit-animation-name:');
      expect(manifest.resources).toMatchObject([
        { name: 'move', sources: ['a.gss'] },
        { name: 'spin', sources: ['b.gss'] }
      ]);
      session.invalidate('/project/a.gss');
      const remaining = finish();
      expect(remaining.manifest.resources).toMatchObject([{ name: 'spin', sources: ['b.gss'] }]);
      expect(remaining.css).toContain(`/assets/${asset}.svg`);
      expect(remaining.css.includes('asset-a.svg')).toBe(asset === 'asset-a');
    }
  );

  it('preserves registered condition wrappers around target-expanded keyframe Assets', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari,
      conditions: { media: ['(min-width: 1px)'] }
    });
    const result = session.replaceStylesheet({
      id,
      source: `
      @media (min-width: 1px) {
        @keyframes move { to { background-image: url("./a.svg"); } }
      }
      .card { animation-name: move; }
    `,
      assetReferences: [{ kind: 'asset', url: './a.svg', identity: 'asset-a' }]
    });
    expect(result.committed).toBe(true);
    let snapshot = session.finalize({ resolveAssetUrl: () => '/assets/asset-a.svg' });
    const mediaBlock = snapshot.css.slice(snapshot.css.indexOf('@media (min-width: 1px)'));
    expect(mediaBlock).toContain('@media (min-width: 1px) {\n  @-webkit-keyframes');
    expect(mediaBlock).toContain('    background-image: url("/assets/asset-a.svg");');
    expect(snapshot.manifest.resources).toHaveLength(1);

    expect(session.invalidate(id)).toMatchObject({ changed: true });
    snapshot = session.finalize({ resolveAssetUrl: () => '/assets/asset-a.svg' });
    expect(snapshot.css).toBe('');
    expect(snapshot.manifest.resources).toHaveLength(0);
  });

  it.each([undefined, oldSafari])(
    'allows conditional keyframe names across different media queries (%s)',
    (stages) => {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        ...(stages ? { compatibilityTargetStages: stages } : {})
      });
      const result = session.replaceStylesheet({
        id,
        source: `
      @media (min-width: 0px) { @keyframes spin { to { opacity: 0; } } }
      @media (max-width: 1000px) { @keyframes spin { to { opacity: 1; } } }
      .card { animation-name: spin; }
    `
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      expect(session.finalize().manifest.resources).toHaveLength(2);
    }
  );

  it.each(['"Gill  Sans"', String.raw`Gill\  Sans`])(
    'keeps %s distinct from Gill Sans when two families share an asset',
    (family) => {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        compatibilityTargetStages: oldSafari
      });
      for (const [file, name] of [
        ['a', family],
        ['b', 'Gill Sans']
      ]) {
        const source = `@font-face { font-family: ${name}; src: url(./brand.woff2) }
          .label { font-family: ${name}, serif } body { font: 14px ${name} }`;
        expect(
          session.replaceStylesheet({
            id: `/project/${file}.gss`,
            source,
            assetReferences: [{ kind: 'asset', url: './brand.woff2', identity: 'brand' }]
          }).committed
        ).toBe(true);
      }
      const { css, manifest } = session.finalize({ resolveAssetUrl: () => '/brand.woff2' });
      expect(manifest.resources).toHaveLength(2);
      expect(css).toContain('font-family: "Gill  Sans";');
      expect(css).toContain('font-family: "Gill  Sans", serif;');
      expect(css).toContain('font: 14px "Gill  Sans";');
    }
  );

  it('checks frame font names before expansion and preserves internal spaces in both copies', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const source = `@media all { @keyframes pick {
      from { font-family: var(--family); }
      to { font: 14px "Gill\\\n  Sans"; display: flex; }
    } }`;
    const bad = session.replaceStylesheet({ id, source: source.replace('Gill', ' Gill') });
    expect(bad).toMatchObject({ committed: false, diagnostics: [{ code: 'GSS1003' }] });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    const names: string[] = [];
    postcss.parse(session.finalize().css).walkAtRules(/keyframes$/, (node) => {
      names.push(node.name);
      const css = node.toString();
      expect(css).toContain('font-family: var(--family);');
      expect(css).toContain('font: 14px "Gill  Sans";');
      expect(css).toContain('display: -webkit-flex;');
    });
    expect(names).toEqual(['-webkit-keyframes', 'keyframes']);
  });

  it('retains target-expanded font and custom-property resources', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    const result = session.replaceStylesheet({
      id,
      source:
        '@font-face { font-family: "X"; src: url("./x.woff2") format("woff2"); } @property --theme { syntax: "<color>"; inherits: false; initial-value: red; } .card { color: var(--theme); }',
      assetReferences: [{ kind: 'asset', url: './x.woff2', identity: 'font-x' }]
    });
    expect(result).toMatchObject({ committed: true });
    const css = session.finalize({ resolveAssetUrl: () => '/assets/x.woff2' }).css;
    expect(css).toContain('@font-face');
    expect(css).toContain('url("/assets/x.woff2")');
    expect(css).toContain('@property --theme');
    expect(css).toContain('color: var(--theme);');
    expect(
      session.finalize({ resolveAssetUrl: () => '/assets/x.woff2' }).manifest.resources
    ).toHaveLength(2);
  });

  it('atomizes functional global selectors with target-expanded resources or Assets cleanly', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: oldSafari
    });
    for (const input of [
      {
        id,
        source:
          '@keyframes move { to { opacity: 1; } } .card:not(:global(.external)) { flex-direction: column; animation-name: move; }'
      },
      {
        id,
        source:
          '.card:not(:global(.external)) { flex-direction: column; background-image: url("./a.svg"); }',
        assetReferences: [{ kind: 'asset' as const, url: './a.svg', identity: 'asset-a' }]
      }
    ]) {
      expect(session.replaceStylesheet(input)).toMatchObject({ committed: true, diagnostics: [] });
    }
  });

  it('rejects an invalid host target transactionally rather than reading Browserslist', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      compatibilityTargetStages: [{ safari: 'not-a-version' }]
    });
    expect(session.replaceStylesheet({ id, source: '.card { display: flex; }' })).toMatchObject({
      committed: false,
      generation: 0,
      diagnostics: [{ code: 'GSS1403', reason: 'invalid-compatibility-target' }]
    });
    expect(session.finalize().css).toBe('');
  });
});

it('falls back safely to authored declaration when a custom compatibility expander loses assets or importance', async () => {
  const { createCompilerSession } = await import('../src/application/compiler-session.js');
  const { parseStylesheet } = await import('../src/infrastructure/postcss-stylesheet-parser.js');
  for (const [source, expand] of [
    ['.a{color:red}', () => undefined],
    [
      '.a{background-image:url(a.png)}',
      () => [{ property: 'background-image', value: 'none', important: false }]
    ],
    ['.a{color:red!important}', () => [{ property: 'color', value: 'red', important: false }]]
  ] as const) {
    const session = createCompilerSession(
      { projectRoot: '/project' },
      { parseStylesheet },
      undefined,
      {
        expand,
        expandResource: (css) => css
      }
    );
    const result = session.replaceStylesheet({ id, source });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    expect(session.finalize().manifest.rules).toHaveLength(1);
  }
});
