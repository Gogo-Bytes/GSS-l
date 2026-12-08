import { describe, expect, it } from 'vitest';
import { createIdentityViewSession as createGssCompilerSession } from './identity-view-session.js';

const id = '/project/Motion.gss';
const media = ['(max-width: 400px)', '(min-width: 401px)', '(min-width: 400px)',
  '(max-width: 1000px)', '(min-width: 1001px)', '(min-width: 100000px)',
  '(max-width: 100001px)', '(min-width: 100002px)',
  '(max-width: 400.5px)', '(min-width: 401.5px)',
  'screen and (max-width: 400px)'];
const config = { projectRoot: '/project', layers: ['base'],
  conditions: { media, supports: ['(display: grid)'] } };
const name = 'pulse';
const source = (first: string, second: string, firstWidth = 10, secondWidth = 30) => `
  @media ${first} { @keyframes pulse { from { width: ${firstWidth}px; } to { width: 20px; } } }
  @media ${second} { @keyframes pulse { from { width: ${secondWidth}px; } to { width: 40px; } } }
  .motion { animation-name: pulse; animation-duration: 1s; animation-play-state: paused; }
`;
const accepted = source('(max-width: 400px)', '(min-width: 401px)');

describe('custom property writes in keyframes', () => {
  const upper = String.raw`\--Tone`, lower = String.raw`\--tone`;
  const animation = '.card{animation:pulse 1s -2s both paused;opacity:var(--Tone,.8)}';
  it('keeps both case-distinct variants when the registered widths are disjoint', () => {
    const session = createGssCompilerSession(config);
    const source = `@media (max-width: 400px){@keyframes pulse{to{${upper}:.4}}}` +
      `@media (min-width: 401px){@keyframes pulse{to{${lower}:.4}}}${animation}`;
    expect(session.replaceStylesheet({ id, source })).toMatchObject({ committed: true, diagnostics: [] });
    const { manifest, css } = session.finalize();
    expect(manifest.resources).toMatchObject([{ name }, { name }]);
    expect(css).toContain(`${upper}: .4;`);
    expect(css).toContain(`${lower}: .4;`);
  });

  it('retains the host asset-loss rejection with or without an explicit asset binding', () => {
    for (const bound of [false, true]) {
      const session = createGssCompilerSession({ ...config, compatibilityTargetStages: [{ chrome: '120' }] });
      expect(session.replaceStylesheet({ id, source: `@keyframes pulse{to{${upper}:.4}}` }).committed).toBe(true);
      const before = session.finalize();
      expect(session.replaceStylesheet({ id, source: `@keyframes pulse{to{${lower}:url(./dot.svg);${upper}:.4}}`,
        ...(bound && { assetReferences: [{ url: './dot.svg', identity: 'dot.svg' }] }) }))
        .toMatchObject({ committed: false, diagnostics: [{ code: 'GSS1101' }] });
      expect(session.finalize()).toEqual(before);
    }
  });

  it.each(['--Line', String.raw`\--Line`])('does not deduplicate different values of %s when the frame also binds a URL', name => {
    const bare = String.raw`slot\ `, protectedValue = bare + '/**/';
    for (const target of [false, true]) {
      const session = createGssCompilerSession({ ...config, ...(target && { compatibilityTargetStages: [{ chrome: '120' }] }) });
      const frame = (value: string) => `@keyframes pulse{to{${name}:${value};background-image:url(./dot.svg)}}`;
      const update = (...values: string[]) => session.replaceStylesheet({ id, source: values.map(frame).join('\n'),
        assetReferences: [{ url: './dot.svg', identity: 'dot.svg' }] });
      expect(update(protectedValue, protectedValue).committed).toBe(true);
      const before = session.finalize({ resolveAssetUrl: () => '/dot.svg' });
      expect(before.css).toContain(`${target ? '--Line' : name}: ${protectedValue};`);
      for (const values of [[protectedValue, bare], [bare, protectedValue]]) {
        expect(update(...values)).toMatchObject({ committed: false, diagnostics: [{ code: 'GSS1301' }] });
        expect(session.finalize({ resolveAssetUrl: () => '/dot.svg' })).toEqual(before);
      }
    }
  });

  it('does not split an existing registration over an optional final hex terminator', () => {
    for (const target of [false, true]) for (const bound of [false, true]) {
      const session = createGssCompilerSession({ ...config, ...(target && { compatibilityTargetStages: [{ chrome: '120' }] }) });
      const frame = (suffix: string) => `@keyframes pulse{to{--Line:slot\\20${suffix};background-image:url(dot.svg)}}`;
      expect(session.replaceStylesheet({ id, source: frame('') + frame(' /**/'),
        ...(bound && { assetReferences: [{ url: 'dot.svg', identity: 'dot.svg' }] }) }).committed).toBe(true);
      const { manifest } = session.finalize({ resolveAssetUrl: () => '/dot.svg' });
      expect(manifest.resources).toHaveLength(1);
      expect(manifest.resources[0]?.origins).toHaveLength(2);
    }
  });

  it('does not move a corrected registration ahead of unrelated keyframes', () => {
    const compile = (name: string) => {
      const session = createGssCompilerSession(config);
      expect(session.replaceStylesheet({ id, source: `@keyframes z{to{${name}:.4}}@keyframes a{to{color:red}}` }).committed).toBe(true);
      return session.finalize().manifest.resources.map(r => r.name);
    };
    expect(compile(upper)).toEqual(compile(lower));
  });

  for (const target of [false, true]) for (const bound of [false, true]) {
    it(`checks both names before sharing registrations (host=${target}, asset=${bound})`, () => {
      const session = createGssCompilerSession({ ...config, ...(target && { compatibilityTargetStages: [{ chrome: '120' }] }) });
      const frame = (p: string) => `@keyframes pulse{to{${p}:.4;${bound ? 'background-image:url(./dot.svg)' : ''}}}`;
      const update = (...names: string[]) => session.replaceStylesheet({ id, source: names.map(frame).join('\n') + animation,
        ...(bound && { assetReferences: [{ url: './dot.svg', identity: 'dot.svg' }] }) });
      const finish = () => session.finalize({ resolveAssetUrl: () => '/assets/dot.svg' });
      for (const [first, second] of [[upper, upper], [String.raw`\2D -Tone`, String.raw`\2d -Tone`]] as const) {
        expect(update(first, second)).toMatchObject({ committed: true, diagnostics: [] });
        const snapshot = finish();
        expect(snapshot.manifest.resources).toMatchObject([{ kind: 'keyframes', origins: [
          { range: { start: 0 } }, { range: { start: frame(first).length + 1 } }
        ] }]);
        expect(snapshot.css.match(/@keyframes /g)).toHaveLength(1);
        expect(snapshot.css).toContain(`${target ? '--Tone' : first}: .4;`);
        if (bound) expect(snapshot.css).toContain('/assets/dot.svg');
      }
      const before = finish(), schema = session.getScopeSchema(id);
      for (const pair of [[upper, lower], [lower, upper], ['--tone', '--Tone'], [upper, '--Tone']]) {
        expect(update(...pair), pair.join(', ')).toMatchObject({ committed: false, generation: before.generation,
          diagnostics: [{ code: 'GSS1301', reason: 'conflicting-global-resource' }] });
        expect(finish()).toEqual(before);
        expect(session.getScopeSchema(id)).toEqual(schema);
      }
      // Historically a bound, host-serialized resource can share different spellings of the same write.
      expect(update(String.raw`\2d -Tone`, upper).committed).toBe(target && bound);
    });
  }
});

describe('disjoint keyframe definitions within one Module', () => {
  it('does not use NBSP as whitespace to prove two registered queries disjoint', () => {
    const narrow = '(max-width:\u00a0400px)', wide = '(min-width: 401px)';
    const session = createGssCompilerSession({ projectRoot: '/project', conditions: { media: [narrow, wide] } });
    expect(session.replaceStylesheet({ id, source: '.motion{color:red}' }).committed).toBe(true);
    const previous = session.finalize();
    expect(session.replaceStylesheet({ id, source: source(narrow, wide) }))
      .toMatchObject({ committed: false, generation: previous.generation, diagnostics: [{ code: 'GSS1301' }] });
    expect(session.finalize()).toEqual(previous);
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
    expect(snapshot.manifest.resources.filter((resource) => resource.kind === 'keyframes'))
      .toMatchObject([{ name, sources: ['Motion.gss'] }, { name, sources: ['Motion.gss'] }]);
    const origins = snapshot.manifest.resources.filter((resource) => resource.kind === 'keyframes')
      .map((resource) => resource.origins[0]?.range.start);
    expect(origins).toHaveLength(2);
    expect(new Set(origins).size).toBe(2);

    const reversed = createGssCompilerSession(config);
    expect(reversed.replaceStylesheet({ id, source: `
      @media (min-width: 401px) { @keyframes pulse { from { width: 30px; } to { width: 40px; } } }
      @media (max-width: 400px) { @keyframes pulse { from { width: 10px; } to { width: 20px; } } }
      .motion { animation-name: pulse; animation-duration: 1s; animation-play-state: paused; }
    ` }).committed).toBe(true);
    expect(reversed.finalize().css).toBe(snapshot.css);
  });

  it.each([
    ['overlap at a shared boundary', source('(max-width: 400px)', '(min-width: 400px)')],
    ['same-direction bounds', source('(max-width: 400px)', '(max-width: 1000px)')],
    ['third non-exclusive variant', `${accepted}
      @media (min-width: 1001px) { @keyframes pulse { to { width: 50px; } } }`],
    ['fractional bounds', source('(max-width: 400.5px)', '(min-width: 401.5px)')],
    ['too-large bounds', source('(max-width: 100001px)', '(min-width: 100002px)')],
    ['compound width query', source('screen and (max-width: 400px)', '(min-width: 401px)')],
    ['unregistered width query', source('(max-width: 450px)', '(min-width: 451px)')],
    ['base plus media', `@keyframes pulse { to { width: 10px; } }
      @media (min-width: 401px) { @keyframes pulse { to { width: 30px; } } }
      .motion { animation-name: pulse; }`],
    ['layered variants', `@layer base { ${accepted} }`],
    ['cross-kind conditions', `@media (max-width: 400px) { @keyframes pulse { to { width: 10px; } } }
      @supports (display: grid) { @keyframes pulse { to { width: 30px; } } }
      .motion { animation-name: pulse; }`]
  ])('keeps %s fail-closed with prior CSS, schema and generation', (_, invalid) => {
    const session = createGssCompilerSession(config);
    expect(session.replaceStylesheet({ id, source: accepted }).committed).toBe(true);
    const before = session.finalize();
    const schema = session.getScopeSchema(id);
    const result = session.replaceStylesheet({ id, source: invalid });
    expect(result).toMatchObject({ committed: false, generation: 1,
      diagnostics: [{ code: 'GSS1301', reason: 'conflicting-global-resource' }] });
    expect(session.finalize()).toEqual(before);
    expect(session.getScopeSchema(id)).toEqual(schema);
  });

  it('replaces, invalidates and restores both variants without retaining stale resource frames', () => {
    const session = createGssCompilerSession(config);
    expect(session.replaceStylesheet({ id: '/project/Other.gss', source: '.other { color: green; }' }).committed).toBe(true);
    expect(session.replaceStylesheet({ id, source: accepted }).committed).toBe(true);
    const initial = session.finalize();
    const updated = session.replaceStylesheet({ id, source: source('(max-width: 400px)', '(min-width: 401px)', 12, 32) });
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
