import { expect, it } from 'vitest';
import { createGssCompilerSession } from '../src/index.js';
import { createCompilerSession } from '../src/application/compiler-session.js';
import { createDefaultNameAllocator, shortDigest } from '../src/application/name-allocator.js';
import { parseStylesheet } from '../src/infrastructure/postcss-stylesheet-parser.js';

it('uses SHA-256 first six bytes and legal nine-character production names', () => {
  expect(shortDigest('abc')).toBe('ungWv48B');
  for (const namingMode of ['development', 'production'] as const) {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode });
    expect(
      session.replaceStylesheet({ id: '/project/a.gss', source: '.a { color: red; }' }).committed
    ).toBe(true);
    expect(session.getScopeSchema('/project/a.gss')!.exports.a!.selfClassName).toBe(
      namingMode === 'production' ? 'gZaFa4tBh' : 'g-color-red-ZaFa4tBh'
    );
  }
});

it('rejects intra-module, cross-module and replacement collisions without publishing partial state', () => {
  const session = createCompilerSession({ projectRoot: '/project' }, { parseStylesheet }, () =>
    createDefaultNameAllocator('production', () => 'AAAAAAAA')
  );
  const replace = (id: string, source: string) =>
    session.replaceStylesheet({ id: `/project/${id}.gss`, source });
  expect(replace('a', '.a { color: red; }').committed).toBe(true);
  const previous = session.finalize();
  for (const [id, source] of [
    ['b', '.b { color: blue; }'],
    ['a', '.a { color: blue; }'],
    ['b', '.b { color: red; display: block; }'],
    ['b', '.b :global(.gAAAAAAAA) { color: red; }']
  ]) {
    expect(replace(id!, source!)).toMatchObject({
      committed: false,
      diagnostics: [expect.objectContaining({ reason: 'generated-name-collision' })]
    });
    expect(session.finalize()).toEqual(previous);
  }
  expect(replace('b', '.b { color: red; }').committed).toBe(true);
  session.invalidate('/project/a.gss');
  expect(replace('a', '.a { color: blue; }').committed).toBe(false);
  session.invalidate('/project/b.gss');
  expect(replace('a', '.a { color: blue; }').committed).toBe(true);
});

it.each([false, true])(
  'rejects known external class collisions in either insertion order (%s)',
  (reverse) => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const inputs = [
      { id: '/project/a.gss', source: '.a { color: red; }' },
      { id: '/project/b.gss', source: '.b :global(.gZaFa4tBh) { display: block; }' }
    ];
    if (reverse) {
      inputs.reverse();
    }
    expect(session.replaceStylesheet(inputs[0]!).committed).toBe(true);
    const previous = session.finalize();
    expect(session.replaceStylesheet(inputs[1]!)).toMatchObject({
      committed: false,
      diagnostics: [expect.objectContaining({ reason: 'generated-name-collision' })]
    });
    expect(session.finalize()).toEqual(previous);
  }
);

it.each(['development', 'production'] as const)(
  'shares a class referring to the authored animation name in %s',
  (namingMode) => {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode });
    const a = session.replaceStylesheet({
      id: '/project/a.gss',
      source: '@keyframes fade{to{opacity:.4}}.a{animation:fade 1s}'
    });
    const b = session.replaceStylesheet({ id: '/project/b.gss', source: '.b{animation:fade 1s}' });
    expect(a.module?.compilationMode).toBe('atomic');
    expect(b.module?.compilationMode).toBe('atomic');
    const { css, manifest } = session.finalize();
    expect(manifest.resources).toMatchObject([
      { kind: 'keyframes', name: 'fade', sources: ['a.gss'] }
    ]);
    expect(css).toContain('@keyframes fade {');
    expect(css).toContain('animation: fade 1s;');
    expect(b.module!.scopeSchema.exports.b!.selfClassName).toBe(
      a.module!.scopeSchema.exports.a!.selfClassName
    );
    expect(manifest.rules).toMatchObject([
      { property: 'animation', value: 'fade 1s', sources: ['a.gss', 'b.gss'] }
    ]);
  }
);

it.each([String.raw`animat\69on:fade 1s`, String.raw`animation-n\61me:fade`])(
  'atomizes escaped animation property %s while keeping the same resource name',
  (declaration) => {
    const id = '/project/card.gss',
      source = `@keyframes fade{to{opacity:.4}}.card{${declaration}}`;
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).module?.compilationMode).toBe('atomic');
    const { css } = session.finalize();
    expect(css).toContain('@keyframes fade {');
    expect(css).toContain(declaration.replace(':', ': ') + ';');
  }
);

it('does not put animation names in the generated class namespace', () => {
  const session = createCompilerSession({ projectRoot: '/project' }, { parseStylesheet }, () =>
    createDefaultNameAllocator('production', () => 'AAAAAAAA')
  );
  expect(
    session.replaceStylesheet({
      id: '/project/a.gss',
      source: '@keyframes gAAAAAAAA { to { opacity: 0; } } .a { animation-name: gAAAAAAAA; }'
    }).committed
  ).toBe(true);
  const { css } = session.finalize();
  expect(css).toContain('@keyframes gAAAAAAAA {');
  expect(css).toContain('.gAAAAAAAA {\n  animation-name: gAAAAAAAA;');
});

it('keeps dependent identities, rule order and names deterministic across modes, roots and module traversal', () => {
  const sources = [
    [
      'a.gss',
      '@keyframes spin { to { opacity: 0; } } .a { animation: spin 1s; color: red; } .b { color: blue; }'
    ],
    ['b.gss', '.x:not(.y) { color: green; } .x:hover .z { display: block; }']
  ] as const;
  const compile = (root: string, mode: 'development' | 'production', reverse: boolean) => {
    const session = createGssCompilerSession({ projectRoot: root, namingMode: mode });
    for (const [id, source] of reverse ? [...sources].reverse() : sources) {
      expect(session.replaceStylesheet({ id: `${root}/${id}`, source }).committed).toBe(true);
    }
    return session.finalize();
  };
  const prod = compile('/project', 'production', false);
  expect(compile('/other', 'production', true)).toEqual(prod);
  const dev = compile('/project', 'development', false);
  expect(dev.manifest.rules.map((rule) => rule.className.slice(-8))).toEqual(
    prod.manifest.rules.map((rule) => rule.className.slice(1))
  );
  expect(
    dev.manifest.rules.map(({ property, important, origins }) => ({ property, important, origins }))
  ).toEqual(
    prod.manifest.rules.map(({ property, important, origins }) => ({
      property,
      important,
      origins
    }))
  );
  expect(prod.manifest.resources.map(({ name }) => name)).toEqual(['spin']);
});

it('does not merge different CSS string content values after Unicode normalization', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const a = session.replaceStylesheet({
    id: '/project/a.gss',
    source: '.icon::before { content: "caf\u00e9"; }'
  });
  const b = session.replaceStylesheet({
    id: '/project/b.gss',
    source: '.icon::before { content: "cafe\u0301"; }'
  });
  expect(a.committed && b.committed).toBe(true);
  const composedClass = a.module!.scopeSchema.exports.icon!.selfClassName;
  const decomposedClass = b.module!.scopeSchema.exports.icon!.selfClassName;
  expect(composedClass).not.toBe(decomposedClass);
  const snapshot = session.finalize();
  expect(snapshot.manifest.rules).toEqual([
    expect.objectContaining({ className: composedClass, value: '"caf\u00e9"', sources: ['a.gss'] }),
    expect.objectContaining({
      className: decomposedClass,
      value: '"cafe\u0301"',
      sources: ['b.gss']
    })
  ]);
  expect(snapshot.css).toContain(`.${composedClass}::before`);
  expect(snapshot.css).toContain(`.${decomposedClass}::before`);
});
