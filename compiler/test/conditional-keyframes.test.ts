import { describe, expect, it } from 'vitest';
import { createIdentityViewSession as createGssCompilerSession } from './identity-view-session.js';

const id = '/project/Motion.gss';
const media = [
  '(max-width: 400px)',
  '(min-width: 401px)',
  '(min-width: 400px)',
  '(max-width: 1000px)',
  '(min-width: 1001px)',
  '(min-width: 100000px)',
  '(max-width: 100001px)',
  '(min-width: 100002px)',
  '(max-width: 400.5px)',
  '(min-width: 401.5px)',
  'screen and (max-width: 400px)'
];
const config = {
  projectRoot: '/project',
  layers: ['base'],
  conditions: { media, supports: ['(display: grid)'] }
};
const name = 'pulse';
const source = (first: string, second: string, firstWidth = 10, secondWidth = 30) => `
  @media ${first} { @keyframes pulse { from { width: ${firstWidth}px; } to { width: 20px; } } }
  @media ${second} { @keyframes pulse { from { width: ${secondWidth}px; } to { width: 40px; } } }
  .motion { animation-name: pulse; animation-duration: 1s; animation-play-state: paused; }
`;
const accepted = source('(max-width: 400px)', '(min-width: 401px)');

describe('custom property writes in keyframes', () => {
  const upper = String.raw`\--Tone`,
    lower = String.raw`\--tone`;
  const animation = '.card{animation:pulse 1s -2s both paused;opacity:var(--Tone,.8)}';
  it('keeps both case-distinct variants when the registered widths are disjoint', () => {
    const session = createGssCompilerSession(config);
    const source =
      `@media (max-width: 400px){@keyframes pulse{to{${upper}:.4}}}` +
      `@media (min-width: 401px){@keyframes pulse{to{${lower}:.4}}}${animation}`;
    expect(session.replaceStylesheet({ id, source })).toMatchObject({
      committed: true,
      diagnostics: []
    });
    const { manifest, css } = session.finalize();
    expect(manifest.resources).toMatchObject([{ name }, { name }]);
    expect(css).toContain(`${upper}: .4;`);
    expect(css).toContain(`${lower}: .4;`);
  });

  it('preserves authored resource CSS when compatibility folding would drop an escaped custom property asset', () => {
    for (const bound of [false, true]) {
      const session = createGssCompilerSession({
        ...config,
        compatibilityTargetStages: [{ chrome: '120' }]
      });
      const result = session.replaceStylesheet({
        id,
        source: `@keyframes pulse{to{${lower}:url(./dot.svg);${upper}:.4}}`,
        ...(bound && {
          assetReferences: [{ kind: 'asset', url: './dot.svg', identity: 'dot.svg' }]
        })
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      const css = session.finalize({ resolveAssetUrl: () => '/out/dot.svg' }).css;
      expect(css).toContain(bound ? 'url("/out/dot.svg")' : 'dot.svg');
    }
  });

  it.each(['--Line', String.raw`\--Line`])(
    'does not deduplicate different values of %s when the frame also binds a URL',
    (name) => {
      const bare = String.raw`slot\ `,
        protectedValue = bare + '/**/';
      for (const target of [false, true]) {
        const session = createGssCompilerSession({
          ...config,
          ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
        });
        const frame = (value: string) =>
          `@keyframes pulse{to{${name}:${value};background-image:url(./dot.svg)}}`;
        const update = (...values: string[]) =>
          session.replaceStylesheet({
            id,
            source: values.map(frame).join('\n'),
            assetReferences: [{ kind: 'asset', url: './dot.svg', identity: 'dot.svg' }]
          });
        expect(update(protectedValue, protectedValue).committed).toBe(true);
        const before = session.finalize({ resolveAssetUrl: () => '/dot.svg' });
        expect(before.css).toContain(`${target ? '--Line' : name}: ${protectedValue};`);
        for (const values of [
          [protectedValue, bare],
          [bare, protectedValue]
        ]) {
          expect(update(...values)).toMatchObject({
            committed: false,
            diagnostics: [{ code: 'GSS1301' }]
          });
          expect(session.finalize({ resolveAssetUrl: () => '/dot.svg' })).toEqual(before);
        }
      }
    }
  );

  it('does not split an existing registration over an optional final hex terminator', () => {
    for (const target of [false, true]) {
      for (const bound of [false, true]) {
        const session = createGssCompilerSession({
          ...config,
          ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
        });
        const frame = (suffix: string) =>
          `@keyframes pulse{to{--Line:slot\\20${suffix};background-image:url(dot.svg)}}`;
        expect(
          session.replaceStylesheet({
            id,
            source: frame('') + frame(' /**/'),
            ...(bound && {
              assetReferences: [{ kind: 'asset', url: 'dot.svg', identity: 'dot.svg' }]
            })
          }).committed
        ).toBe(true);
        const { manifest } = session.finalize({ resolveAssetUrl: () => '/dot.svg' });
        expect(manifest.resources).toHaveLength(1);
        expect(manifest.resources[0]?.origins).toHaveLength(2);
      }
    }
  });

  it('does not move a corrected registration ahead of unrelated keyframes', () => {
    const compile = (name: string) => {
      const session = createGssCompilerSession(config);
      expect(
        session.replaceStylesheet({
          id,
          source: `@keyframes z{to{${name}:.4}}@keyframes a{to{color:red}}`
        }).committed
      ).toBe(true);
      return session.finalize().manifest.resources.map((r) => r.name);
    };
    expect(compile(upper)).toEqual(compile(lower));
  });

  for (const target of [false, true]) {
    for (const bound of [false, true]) {
      it(`checks both names before sharing registrations (host=${target}, asset=${bound})`, () => {
        const session = createGssCompilerSession({
          ...config,
          ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
        });
        const frame = (p: string) =>
          `@keyframes pulse{to{${p}:.4;${bound ? 'background-image:url(./dot.svg)' : ''}}}`;
        const update = (...names: string[]) =>
          session.replaceStylesheet({
            id,
            source: names.map(frame).join('\n') + animation,
            ...(bound && {
              assetReferences: [{ kind: 'asset', url: './dot.svg', identity: 'dot.svg' }]
            })
          });
        const finish = () => session.finalize({ resolveAssetUrl: () => '/assets/dot.svg' });
        for (const [first, second] of [
          [upper, upper],
          [String.raw`\2D -Tone`, String.raw`\2d -Tone`]
        ] as const) {
          expect(update(first, second)).toMatchObject({ committed: true, diagnostics: [] });
          const snapshot = finish();
          expect(snapshot.manifest.resources).toMatchObject([
            {
              kind: 'keyframes',
              origins: [{ range: { start: 0 } }, { range: { start: frame(first).length + 1 } }]
            }
          ]);
          expect(snapshot.css.match(/@keyframes /g)).toHaveLength(1);
          expect(snapshot.css).toContain(`${target ? '--Tone' : first}: .4;`);
          if (bound) {
            expect(snapshot.css).toContain('/assets/dot.svg');
          }
        }
        const before = finish(),
          schema = session.getScopeSchema(id);
        for (const pair of [
          [upper, lower],
          [lower, upper],
          ['--tone', '--Tone'],
          [upper, '--Tone']
        ]) {
          expect(update(...pair), pair.join(', ')).toMatchObject({
            committed: false,
            generation: before.generation,
            diagnostics: [{ code: 'GSS1301', reason: 'conflicting-global-resource' }]
          });
          expect(finish()).toEqual(before);
          expect(session.getScopeSchema(id)).toEqual(schema);
        }
        // Historically a bound, host-serialized resource can share different spellings of the same write.
        expect(update(String.raw`\2d -Tone`, upper).committed).toBe(target && bound);
      });
    }
  }
});

describe('conditional keyframe definitions within one Module', () => {
  it('allows conditional keyframes across arbitrary zero-config media, supports and layer scopes', () => {
    const cases = [
      source('(max-width: 400px)', '(min-width: 400px)'),
      source('(max-width: 450px)', '(min-width: 451px)'),
      source('screen and (max-width: 400px)', '(min-width: 401px)'),
      `@keyframes pulse { to { width: 10px; } } @media (min-width: 401px) { @keyframes pulse { to { width: 30px; } } } .motion { animation-name: pulse; }`,
      `@layer base { ${accepted} }`,
      `@media (max-width: 400px) { @keyframes pulse { to { width: 10px; } } } @supports (display: grid) { @keyframes pulse { to { width: 30px; } } }`
    ];
    for (const candidate of cases) {
      const session = createGssCompilerSession({ projectRoot: '/project' });
      expect(session.replaceStylesheet({ id, source: candidate })).toMatchObject({
        committed: true,
        diagnostics: []
      });
    }
  });

  it('keeps both registered width wrappers and one static reference without an authored-order winner', () => {
    const session = createGssCompilerSession(config);
    const result = session.replaceStylesheet({ id, source: accepted });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const snapshot = session.finalize();
    expect(snapshot.css).toContain(`@media (max-width: 400px) {\n  @keyframes ${name}`);
    expect(snapshot.css).toContain(`@media (min-width: 401px) {\n  @keyframes ${name}`);
    expect(snapshot.css).toContain(`animation-name: ${name};`);
    expect(snapshot.css.match(new RegExp(`@keyframes ${name}`, 'g'))).toHaveLength(2);
    expect(
      snapshot.manifest.resources.filter((resource) => resource.kind === 'keyframes')
    ).toMatchObject([
      { name, sources: ['Motion.gss'] },
      { name, sources: ['Motion.gss'] }
    ]);
    const origins = snapshot.manifest.resources
      .filter((resource) => resource.kind === 'keyframes')
      .map((resource) => resource.origins[0]?.range.start);
    expect(origins).toHaveLength(2);
    expect(new Set(origins).size).toBe(2);

    const reversed = createGssCompilerSession(config);
    expect(
      reversed.replaceStylesheet({
        id,
        source: `
      @media (min-width: 401px) { @keyframes pulse { from { width: 30px; } to { width: 40px; } } }
      @media (max-width: 400px) { @keyframes pulse { from { width: 10px; } to { width: 20px; } } }
      .motion { animation-name: pulse; animation-duration: 1s; animation-play-state: paused; }
    `
      }).committed
    ).toBe(true);
    expect(reversed.finalize().css).toBe(snapshot.css);
  });

  it('rejects conflicting keyframe definitions in the exact same condition scope with GSS1301', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source: accepted }).committed).toBe(true);
    const before = session.finalize();
    const schema = session.getScopeSchema(id);
    const sameScopeConflict = `@media (max-width: 400px) { @keyframes pulse { to { width: 10px; } } @keyframes pulse { to { width: 20px; } } }`;
    const result = session.replaceStylesheet({ id, source: sameScopeConflict });
    expect(result).toMatchObject({
      committed: false,
      generation: 1,
      diagnostics: [{ code: 'GSS1301', reason: 'conflicting-global-resource' }]
    });
    expect(session.finalize()).toEqual(before);
    expect(session.getScopeSchema(id)).toEqual(schema);
  });

  it('replaces, invalidates and restores both variants without retaining stale resource frames', () => {
    const session = createGssCompilerSession(config);
    expect(
      session.replaceStylesheet({ id: '/project/Other.gss', source: '.other { color: green; }' })
        .committed
    ).toBe(true);
    expect(session.replaceStylesheet({ id, source: accepted }).committed).toBe(true);
    const initial = session.finalize();
    const updated = session.replaceStylesheet({
      id,
      source: source('(max-width: 400px)', '(min-width: 401px)', 12, 32)
    });
    expect(updated).toMatchObject({ committed: true, diagnostics: [] });
    expect(session.finalize().css).not.toContain('width: 10px;');
    expect(session.finalize().css).not.toContain('width: 30px;');
    expect(session.finalize().css).toContain('width: 12px;');
    expect(session.finalize().css).toContain('width: 32px;');
    expect(session.invalidate(id)).toMatchObject({ changed: true });
    expect(session.finalize().css).not.toContain('@keyframes');
    expect(session.finalize().css).toContain('color: green;');
    expect(session.replaceStylesheet({ id, source: accepted }).committed).toBe(true);
    expect(session.finalize().css).toBe(initial.css);
  });
});

const variants = (define: (n: number) => string) => ({
  base: define(2),
  narrow: `@media (min-width:640px){${define(4)}}`,
  wide: `@media (min-width:1024px){${define(8)}}`,
  grid: `@supports (display:grid){${define(4)}}`,
  panel: `@container panel (min-width:1px){${define(8)}}`
});
const values = (css: string, prop: string) =>
  [...css.matchAll(new RegExp(prop + ':\\s*\\.(\\d)', 'g'))].map((match) => Number(match[1]));
const registration = (name: string, n = 2) =>
  `@property ${name} {syntax:"<number>";inherits:false;initial-value:.${n}}`;
const frame = (name: string, n = 2) => `@keyframes ${name}{to{opacity:.${n}}}`;

describe('conditional resources follow module order', () => {
  const { base, narrow, wide, grid, panel } = variants(
    (n) => frame('pulse', n) + registration('--tone', n)
  );

  it.each([
    [wide + narrow + base, [8, 4, 2]],
    [base + narrow + wide, [2, 4, 8]],
    [wide + base + narrow, [8, 2, 4]],
    [grid + base, [4, 2]],
    [panel + base, [8, 2]],
    [panel + grid + base, [8, 4, 2]],
    [base + grid + panel, [2, 4, 8]],
    ['@supports (display:grid){' + narrow + '}@supports (color:red){' + wide + '}', [4, 8]],
    ['@layer theme{' + grid + wide + base + '}', [4, 8, 2]],
    ['@layer {' + panel + narrow + base + '}', [8, 4, 2]],
    ['@layer theme{' + wide + narrow + base + '}', [8, 4, 2]],
    ['@layer {' + wide + narrow + base + '}', [8, 4, 2]],
    [wide.replace('pulse', '"pulse"') + base, [8, 2]],
    [wide.replace('--tone', String.raw`--\74 one`) + base, [8, 2]]
  ] as const)('orders preserved and planned resource definitions in %s', (source, expected) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    const { css } = session.finalize();
    expect(values(css, 'opacity')).toEqual(expected);
    expect(values(css, 'initial-value')).toEqual(expected);
  });

  it('keeps explicitly configured resource groups at their original positions', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project',
      conditions: { supports: ['(display:grid)'], container: ['panel (min-width:1px)'] }
    });
    for (const [source, expected] of [
      [grid + base, [2, 4]],
      [panel + base, [2, 8]]
    ] as const) {
      expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
      const { css } = session.finalize();
      expect(values(css, 'opacity')).toEqual(expected);
      expect(values(css, 'initial-value')).toEqual(expected);
    }
    const unlisted =
      '@supports (display:flex){@keyframes pulse{to{opacity:.4}}}' +
      '@supports (color:red){@keyframes pulse{to{opacity:.8}}}';
    expect(session.replaceStylesheet({ id, source: unlisted }).committed).toBe(true);
    expect(values(session.finalize().css, 'opacity')).toEqual([8, 4]);
    const sameGroup =
      '@supports (display:grid){@keyframes "pulse"{to{opacity:.4}}@keyframes pulse{to{opacity:.8}}}';
    expect(session.replaceStylesheet({ id, source: sameGroup }).committed).toBe(true);
    expect(values(session.finalize().css, 'opacity')).toEqual([8, 4]);
  });

  it('uses the last occurrence of a repeated definition and retains both origins', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source: base + narrow + base }).committed).toBe(true);
    const { css, manifest } = session.finalize();
    expect(values(css, 'opacity')).toEqual([4, 2]);
    expect(values(css, 'initial-value')).toEqual([4, 2]);
    expect(manifest.resources.filter((r) => r.origins.length === 2)).toHaveLength(2);
  });
});

describe('resource ownership across modules', () => {
  const a = '/project/a.gss';
  const b = '/project/b.gss';
  const { base: tone, narrow, wide, grid, panel } = variants((n) => registration('--tone', n));
  const escaped = String.raw`@media (min-width:640px){@property --\74 one{syntax:"<number>";inherits:false;initial-value:.4}}`;

  it.each([
    [narrow, tone],
    [narrow + tone, tone + wide],
    [grid + tone, tone + panel],
    [grid, panel],
    [wide, wide],
    [`@media(max-width:639px){${tone}}`, narrow],
    [`@layer theme{${grid}}`, tone],
    [`@layer {${tone}}`, panel],
    [`@scope (.root){${tone}}`, tone],
    [`@starting-style{${tone}}`, tone],
    [escaped, registration(String.raw`\--tone`)],
    [registration('--tone\\ '), `@media all{${registration('--tone\\20')}}`]
  ])('rejects split @property registrations in either order: %s vs %s', (left, right) => {
    expectConflict(left, right, '--tone');
  });

  const pulse = frame('pulse');
  it.each([
    [pulse, pulse, 'pulse'],
    [pulse, frame('pulse', 8), 'pulse'],
    [`@layer theme{${pulse}}`, `@layer {${pulse}}`, 'pulse'],
    [`@media(max-width:639px){${pulse}}`, `@media(min-width:640px){${pulse}}`, 'pulse'],
    [`@supports(display:grid){${pulse}}`, '@-webkit-keyframes pulse{}', 'pulse'],
    [frame('"pulse"'), frame(String.raw`\70 ulse`), 'pulse'],
    [frame('pulse\\ '), frame('"pulse "'), 'pulse '],
    [frame('""'), frame("''"), '""'],
    [frame('"none"'), frame(String.raw`'\6e one'`), 'none']
  ])('rejects a second @keyframes owner in either order: %s vs %s', expectConflict);

  function expectConflict(left: string, right: string, name: string) {
    for (const [first, second] of [
      [left, right],
      [right, left]
    ] as const) {
      const session = createGssCompilerSession({ projectRoot: '/project' });
      expect(session.replaceStylesheet({ id: a, source: first }).committed).toBe(true);
      const source = `/*😀*/\r\n${second}`;
      const rejected = session.replaceStylesheet({ id: b, source });
      expect(rejected).toMatchObject({
        committed: false,
        generation: 1,
        diagnostics: [
          { code: 'GSS1301', id: b, phase: 'registry', reason: 'conflicting-global-resource' }
        ]
      });
      const { message, range } = rejected.diagnostics[0]!;
      expect(message).toContain('a.gss');
      expect(message).toContain('b.gss');
      expect(message).toContain(name);
      expect(message).not.toContain('/project');
      const definition = source.slice(range!.start, range!.end);
      expect(definition).toMatch(/^@(?:property|(?:-webkit-)?keyframes) [^{}]+\{.*\}$/);
    }
  }

  it('leaves invalid names unclaimed and distinguishes case and resource kinds', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const names = ['pulse', '"none"', '"initial"', '"-1"', '--tone'];
    const others = ['Pulse', String.raw`\6e one`, 'INITIAL', '-1', 'pul/**/se', 'pulse extra'];
    const frames = (list: string[]) => list.map((name) => frame(name)).join('');
    expect(session.replaceStylesheet({ id: a, source: frames(names) }).committed).toBe(true);
    expect(session.replaceStylesheet({ id: b, source: frames(others) + tone }).committed).toBe(
      true
    );
  });

  it('keeps the old animation consumer on conflict and releases the name on invalidation', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const put = (id: string, source: string) => session.replaceStylesheet({ id, source });
    const owner = `@media (min-width:640px){${frame('pulse', 8)}}${pulse}`;
    expect(put(a, pulse).committed).toBe(true);
    expect(put(a, owner).committed).toBe(true);
    expect(put(b, '.b{animation:pulse 1s}').committed).toBe(true);
    const before = session.finalize();
    const schema = session.getScopeSchema(b);
    expect(put(b, `${pulse}.new{color:red}`)).toMatchObject({
      committed: false,
      generation: before.generation,
      diagnostics: [{ code: 'GSS1301' }]
    });
    expect(session.finalize()).toEqual(before);
    expect(session.getScopeSchema(b)).toEqual(schema);
    session.invalidate(a);
    expect(put(b, owner).committed).toBe(true);
    expect(values(session.finalize().css, 'opacity')).toEqual([8, 2]);
  });

  it('rolls back a split registration and permits consolidation after invalidation', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const put = (id: string, source: string) => session.replaceStylesheet({ id, source });
    expect(put(a, tone).committed).toBe(true);
    expect(put(b, tone + '.b{--tone:.5}').committed).toBe(true);
    const shared = session.finalize();
    expect(shared.manifest.resources).toHaveLength(1);
    expect(put(b, tone + escaped + '.b{--tone:.9}')).toMatchObject({
      committed: false,
      generation: shared.generation,
      diagnostics: [{ code: 'GSS1301' }]
    });
    expect(session.finalize()).toEqual(shared);
    session.invalidate(a);
    expect(put(b, tone + escaped).committed).toBe(true);
    expect(put(b, escaped + tone).committed).toBe(true);
    expect(values(session.finalize().css, 'initial-value')).toEqual([4, 2]);
    const unrelated = ['--Tone', '"--tone"', '--t/*c*/one', '--tone extra']
      .map((name) => registration(name))
      .join('');
    expect(put(a, unrelated + '.a{--tone:.6;opacity:var(--tone)}').committed).toBe(true);
  });

  it('does not treat a layer alone as a condition', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id: a, source: tone }).committed).toBe(true);
    expect(session.replaceStylesheet({ id: b, source: `@layer theme{${tone}}` }).committed).toBe(
      true
    );
  });
});
