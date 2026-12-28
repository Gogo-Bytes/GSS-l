import { createGssCompilerSession as createPublicSession } from '../src/index.js';
import { expect, it } from 'vitest';
import { createIdentityViewSession as createGssCompilerSession } from './identity-view-session.js';

function compile(
  source: string,
  config: Omit<Parameters<typeof createGssCompilerSession>[0], 'projectRoot'> = {}
) {
  const session = createGssCompilerSession({ projectRoot: '/project', ...config });
  expect(session.replaceStylesheet({ id: '/project/Reuse.gss', source })).toMatchObject({
    committed: true,
    diagnostics: []
  });
  return session;
}
function classes(session: ReturnType<typeof compile>, name: string) {
  return session.getScopeSchema('/project/Reuse.gss')!.exports[name]!.selfClassName;
}

it('shares adjacent identical pure occurrences at the canonical first rank before numbering the next competitor', () => {
  const session = compile('.a{color:red}.b{color:red}.c{color:blue}');
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
  expect(classes(session, 'a')).not.toContain('--rank_');
  expect(classes(session, 'c')).toContain('--rank_2');
  const rules = session.finalize().manifest.rules;
  expect(rules.map(({ value }) => value)).toEqual(['red', 'blue']);
  expect(rules[0]!.origins).toHaveLength(2);
});

it('retains unlike and interleaved writes and early-only membership', () => {
  const session = compile(
    '.early{color:red}.middle{color:blue}.late{color:red}.last{color:red}.next{color:green}'
  );
  expect(classes(session, 'early')).not.toBe(classes(session, 'late'));
  expect(classes(session, 'late')).toBe(classes(session, 'last'));
  expect(classes(session, 'early')).not.toContain('--rank_');
  expect(classes(session, 'late')).toContain('--rank_3');
  expect(classes(session, 'next')).toContain('--rank_4');
  expect(session.finalize().manifest.rules.map(({ value }) => value)).toEqual([
    'red',
    'blue',
    'red',
    'green'
  ]);
});

it.each(['.a,.b:hover', '.b:hover,.a', '.a,.b[aria-pressed="true"]', '.b[aria-pressed="true"],.a'])(
  'treats every branch of %s as a whole-bucket barrier',
  (branches) => {
    const session = compile(`${branches}{color:red}.c{color:red}.d{color:red}`);
    expect(classes(session, 'a')).not.toBe(classes(session, 'c'));
    expect(classes(session, 'c')).toBe(classes(session, 'd'));
    expect(classes(session, 'c')).toContain('--rank_2');
  }
);

it('shares whole pure comma buckets while aggregating all origins', () => {
  const session = compile('.a,.b{color:red}.c,.d{color:red}.e{color:blue}');
  for (const name of ['b', 'c', 'd']) {
    expect(classes(session, name)).toBe(classes(session, 'a'));
  }
  expect(classes(session, 'e')).toContain('--rank_2');
  expect(session.finalize().manifest.rules).toHaveLength(2);
  expect(session.finalize().manifest.rules[0]!.origins).toHaveLength(2);
});

it.each([
  '.a:hover{color:red}.b:hover{color:red}',
  '.a[aria-pressed="true"]{color:red}.b[aria-pressed="true"]{color:red}',
  '.a::before{color:red}.b::before{color:red}',
  '.root .a{color:red}.root .b{color:red}',
  '.root:hover .a{color:red}.root:hover .b{color:red}',
  '.root > .a{color:red}.root > .b{color:red}',
  '.a:has(> .flag){color:red}.b:has(> .flag){color:red}'
])('does not contract contextual, owned, runtime or pseudo occurrences: %s', (source) => {
  const session = compile(source, {
    conditions: {
      media: ['(min-width:1px)'],
      supports: ['(display:grid)'],
      container: ['(min-width:1px)']
    }
  });
  expect(
    session.finalize().manifest.rules.filter(({ property }) => property === 'color')
  ).toHaveLength(2);
});

it('keeps layer, importance and pseudo bands separate and preserves native specificity', () => {
  const session = compile(
    '@layer first{.a{color:red}.b{color:red!important}.c::before{color:red}.d:disabled{color:blue}}@layer second{.e{color:red}.f{color:red}}',
    { layers: ['first', 'second'] }
  );
  expect(classes(session, 'a')).not.toBe(classes(session, 'b'));
  expect(classes(session, 'a')).not.toBe(classes(session, 'c'));
  expect(classes(session, 'a')).not.toBe(classes(session, 'e'));
  expect(classes(session, 'e')).toBe(classes(session, 'f'));
  expect(
    session.finalize().manifest.rules.find(({ value }) => value === 'blue')!.selector
  ).toContain(':disabled');
  expect(session.finalize().manifest.rules.find(({ important }) => important)!.value).toBe('red');
});

const directionalProperties = [
  'margin',
  'padding',
  'inset',
  'scroll-margin',
  'scroll-padding'
].flatMap((family) => [
  family,
  ...['top', 'right', 'bottom', 'left'].map((side) =>
    family === 'inset' ? side : `${family}-${side}`
  ),
  ...['inline', 'block'].flatMap((axis) => [
    `${family}-${axis}`,
    `${family}-${axis}-start`,
    `${family}-${axis}-end`
  ])
]);
it.each(
  directionalProperties.filter(
    (property) =>
      !/^(?:(?:margin|padding|scroll-margin|scroll-padding)-(?:top|right|bottom|left)|top|right|bottom|left)$/.test(
        property
      )
  )
)('keeps shorthand and logical directional property %s isolated', (property) => {
  const session = compile(`.a{${property}:1px}.b{${property}:1px}`);
  expect(classes(session, 'a')).not.toContain('--rank_');
  expect(classes(session, 'b')).toContain('--rank_2');
  expect(session.finalize().manifest.rules).toHaveLength(2);
});

it.each([
  '.b{margin-left:2px}.c{margin-inline-start:1px}',
  '.a{margin-inline-start:1px}.b{margin-left:2px}.c{margin-inline-start:1px}.d{margin-left:3px}'
])('retains fixed physical priority and both logical/physical writes: %s', (source) => {
  const session = compile(source);
  const selected = new Set(`${classes(session, 'b')} ${classes(session, 'c')}`.split(' '));
  expect(
    session
      .finalize()
      .manifest.rules.filter(({ className }) => selected.has(className))
      .map(({ value }) => value)
  ).toEqual(['1px', '2px']);
});

it('does not canonicalize different value spellings into a reusable run', () => {
  const session = compile('.a{color:red}.b{color:#ff0000}.c{color:red}');
  expect(session.finalize().manifest.rules.map(({ value }) => value)).toEqual([
    'red',
    '#ff0000',
    'red'
  ]);
});

it('keeps source-sensitive asset identities while sharing only identical module-local spelling', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  for (const [id, identity] of [
    ['A', 'asset-a'],
    ['B', 'asset-b']
  ]) {
    expect(
      session.replaceStylesheet({
        id: `/project/${id}.gss`,
        source: '.a{background-image:url("./icon.png")}.b{background-image:url("./icon.png")}',
        assetReferences: [{ kind: 'asset', url: './icon.png', identity: identity! }]
      }).committed
    ).toBe(true);
    const exports = session.getScopeSchema(`/project/${id}.gss`)!.exports;
    expect(exports.a!.selfClassName).toBe(exports.b!.selfClassName);
  }
  expect(session.getScopeSchema('/project/A.gss')!.exports.a!.selfClassName).not.toBe(
    session.getScopeSchema('/project/B.gss')!.exports.a!.selfClassName
  );
  expect(session.finalize({ resolveAssetUrl: (identity) => `/${identity}.png` }).css).toContain(
    '/asset-a.png'
  );
  expect(session.finalize({ resolveAssetUrl: (identity) => `/${identity}.png` }).css).toContain(
    '/asset-b.png'
  );
});

it.each([
  ['color', 'red', 'blue', 'green'],
  ['margin-left', '1px', '2px', '3px']
])(
  'converges %s reuse, schemas, origins and maps after real mutations, invalid replacement, permutations and relocation',
  (property, first, second, third) => {
    const sources = [
      `.a{${property}:${first}}.b{${property}:${first}}.c{${property}:${second}}`,
      `.c{${property}:${second}}.a{${property}:${first}}.b{${property}:${first}}`,
      `.a{${property}:${first}}.b{${property}:${first}}.c{${property}:${third}}`
    ];
    const live = new Map<string, string>();
    const session = createGssCompilerSession({
      projectRoot: '/project',
      atomizationFallback: 'error'
    });
    const view = (compiler: typeof session, root: string) => {
      const { generation: _generation, ...snapshot } = compiler.finalize();
      void _generation;
      return {
        snapshot,
        schemas: [...live.keys()].sort().map((id) => compiler.getScopeSchema(`${root}/${id}`))
      };
    };
    const assertClean = () => {
      const entries = [...live];
      const permutations =
        entries.length === 3
          ? [
              [0, 1, 2],
              [0, 2, 1],
              [1, 0, 2],
              [1, 2, 0],
              [2, 0, 1],
              [2, 1, 0]
            ]
          : [entries.map((_, i) => i)];
      for (const root of ['/project', '/relocated']) {
        for (const order of permutations) {
          const clean = createGssCompilerSession({
            projectRoot: root,
            atomizationFallback: 'error'
          });
          for (const index of order) {
            const [id, source] = entries[index]!;
            expect(clean.replaceStylesheet({ id: `${root}/${id}`, source }).committed).toBe(true);
          }
          expect(view(session, '/project')).toEqual(view(clean, root));
        }
      }
    };
    for (const [id, source] of [
      ['A.gss', sources[0]!],
      ['B.gss', sources[0]!],
      ['A.gss', sources[1]!],
      ['C.gss', sources[2]!]
    ]) {
      expect(session.replaceStylesheet({ id: `/project/${id}`, source: source! }).committed).toBe(
        true
      );
      live.set(id!, source!);
      assertClean();
    }
    const before = view(session, '/project');
    expect(
      session.replaceStylesheet({ id: '/project/A.gss', source: '.a { broken }' }).committed
    ).toBe(false);
    expect(view(session, '/project')).toEqual(before);
    assertClean();
    expect(session.invalidate('/project/B.gss').changed).toBe(true);
    live.delete('B.gss');
    assertClean();
    expect(session.invalidate('/project/B.gss').changed).toBe(false);
    assertClean();
    expect(session.replaceStylesheet({ id: '/project/B.gss', source: sources[0]! }).committed).toBe(
      true
    );
    live.set('B.gss', sources[0]!);
    assertClean();
  }
);

it('does not assume a single authored node has only a single uncomplicated target binding', () => {
  const session = compile('.a{color:red}.root .a{display:block}.b{color:red}.c{color:red}');
  expect(classes(session, 'a')).not.toBe(classes(session, 'b'));
  expect(classes(session, 'b')).toBe(classes(session, 'c'));
  expect(classes(session, 'b')).toContain('--rank_2');
});

it('shares identical important writes within their band without crossing a normal competitor', () => {
  const session = compile('.a{color:red!important}.b{color:red!important}.c{color:blue}');
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
  expect(classes(session, 'a')).not.toContain('--rank_');
  expect(
    session.finalize().manifest.rules.map(({ value, important }) => [value, important])
  ).toEqual([
    ['blue', false],
    ['red', true]
  ]);
});

it('keeps equal property ranks at different output slots distinct across modules and converges after replacement', () => {
  const sources = [
    '.a{margin-left:1px}.x{margin-inline-start:2px}',
    '.b{margin-left:1px}.x{margin-inline-start:2px}.y{margin-inline-start:3px}.z{margin-inline-start:4px}'
  ];
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const replace = (index: number, source: string) => {
    expect(session.replaceStylesheet({ id: `/project/${index}.gss`, source }).committed).toBe(true);
  };
  sources.forEach((source, index) => replace(index, source));
  const a = session.getScopeSchema('/project/0.gss')!.exports.a!.selfClassName;
  const b = session.getScopeSchema('/project/1.gss')!.exports.b!.selfClassName;
  expect(a).toContain('--rank_1--order_2');
  expect(b).toContain('--rank_1--order_4');
  expect(a).not.toBe(b);
  const rules = session.finalize().manifest.rules;
  const lastLogical = rules.findIndex(
    ({ property, value }) => property === 'margin-inline-start' && value === '4px'
  );
  expect(rules.findIndex(({ className }) => className === b)).toBeGreaterThan(lastLogical);
  const { generation: _generation, ...before } = session.finalize();
  void _generation;
  expect(
    session.replaceStylesheet({ id: '/project/1.gss', source: '.b { broken }' }).committed
  ).toBe(false);
  const { generation: _failedGeneration, ...failed } = session.finalize();
  void _failedGeneration;
  expect(failed).toEqual(before);
  replace(1, sources[0]!);
  replace(1, sources[1]!);
  const clean = createGssCompilerSession({ projectRoot: '/project' });
  for (const index of [1, 0]) {
    expect(
      clean.replaceStylesheet({ id: `/project/${index}.gss`, source: sources[index]! }).committed
    ).toBe(true);
  }
  const { generation: _liveGeneration, ...live } = session.finalize();
  void _liveGeneration;
  const { generation: _cleanGeneration, ...fresh } = clean.finalize();
  void _cleanGeneration;
  expect(live).toEqual(fresh);
  expect(session.getScopeSchema('/project/1.gss')).toEqual(clean.getScopeSchema('/project/1.gss'));
});

const physicalWrites = [
  ...['margin', 'padding', 'scroll-margin', 'scroll-padding'].flatMap((family) =>
    ['top', 'right', 'bottom', 'left'].map((side) => [`${family}-${side}`, '1px', '2px'])
  ),
  ...[
    'top',
    'right',
    'bottom',
    'left',
    'width',
    'height',
    'min-width',
    'min-height',
    'max-width',
    'max-height',
    'border-top-width',
    'border-right-width',
    'border-bottom-width',
    'border-left-width',
    'border-top-left-radius',
    'border-top-right-radius',
    'border-bottom-right-radius',
    'border-bottom-left-radius'
  ].map((property) => [property, '1px', '2px']),
  ['border-left-style', 'solid', 'dashed'],
  ['border-left-color', 'red', 'blue'],
  ['overflow-x', 'hidden', 'scroll'],
  ['overscroll-behavior-y', 'contain', 'none']
];
it.each(physicalWrites)(
  'shares isolated physical %s runs, retains origins and numbers distinct competitors',
  (property, value, other) => {
    const session = compile(
      `.a,.alias{${property}:${value}}.b{${property}:${value}}.c{${property}:${other}}.d{${property}:${value}}`
    );
    expect(classes(session, 'a')).toBe(classes(session, 'b'));
    expect(classes(session, 'alias')).toBe(classes(session, 'a'));
    expect(classes(session, 'a')).not.toBe(classes(session, 'd'));
    expect(classes(session, 'c')).toContain('--rank_2--order_2');
    const rules = session.finalize().manifest.rules;
    expect(rules.map(({ value }) => value)).toEqual([value, other, value]);
    expect(rules[0]!.origins).toHaveLength(2);
  }
);

it('uses competition adjacency rather than source adjacency for isolated physical writes', () => {
  const session = compile('.a{margin-left:1px}.x{color:red}.b{margin-left:1px}');
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
  expect(session.finalize().manifest.rules).toHaveLength(2);
});

it.each([
  '.a{margin-left:1px}.b{margin-left:1px}.x{margin-inline-start:2px}',
  '.a{margin-left:1px}.b{margin-left:1px}.x{margin:var(--space)}',
  '.a{border-left-width:1px}.b{border-left-width:1px}.x{border-width:thin}',
  '.a:hover{margin-left:1px}.b:hover{margin-left:1px}',
  '.a,.x:hover{margin-left:1px}.b{margin-left:1px}',
  '.a,.x[aria-pressed="true"]{margin-left:1px}.b{margin-left:1px}',
  '.a{margin-left:1px}.root .a{display:block}.b{margin-left:1px}',
  '.a{margin-left:1px}.b{margin-left:1.0px}'
])('preserves physical reuse barriers: %s', (source) => {
  const session = compile(source);
  expect(classes(session, 'a')).not.toBe(classes(session, 'b'));
});

it('keeps physical reuse within layer and importance bands', () => {
  const session = compile(
    '@layer one{.a{margin-left:1px!important}.b{margin-left:1px!important}.c{margin-left:1px}}@layer two{.d{margin-left:1px}}',
    { layers: ['one', 'two'] }
  );
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
  expect(classes(session, 'a')).not.toBe(classes(session, 'c'));
  expect(classes(session, 'c')).not.toBe(classes(session, 'd'));
});

it('keeps compatibility and unknown-property atomic sharing decisions for physical reuse inputs', () => {
  const source = '.a{margin-left:1px}.b{margin-left:1px}';
  const compatible = compile(source, { compatibilityTargetStages: [{ chrome: '120.0' }] });
  expect(compatible.finalize().report).toMatchObject({ atomicModules: 1, preservedModules: 0 });
  expect(classes(compatible, 'a')).toBe(classes(compatible, 'b'));
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const withUnknown = source + '.x{future-paint:1}';
  expect(
    session.replaceStylesheet({ id: '/project/Reuse.gss', source: withUnknown })
  ).toMatchObject({ committed: true, module: { compilationMode: 'atomic' }, diagnostics: [] });
  expect(session.finalize().manifest.rules).toHaveLength(2);
  expect(session.finalize().css.match(/margin-left: 1px/g)).toHaveLength(1);
});

it('splits and restores physical sharing when an alias enters and leaves the competing family', () => {
  const source = '.a{margin-left:1px}.b{margin-left:1px}';
  const mixed = source + '.x{margin-inline-start:2px}';
  const session = compile(source);
  const compareFresh = (input: string) => {
    const fresh = compile(input);
    expect(session.finalize()).toEqual({
      ...fresh.finalize(),
      generation: session.finalize().generation
    });
    expect(session.getScopeSchema('/project/Reuse.gss')).toEqual(
      fresh.getScopeSchema('/project/Reuse.gss')
    );
  };
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
  expect(session.replaceStylesheet({ id: '/project/Reuse.gss', source: mixed }).committed).toBe(
    true
  );
  expect(classes(session, 'a')).not.toBe(classes(session, 'b'));
  compareFresh(mixed);
  const before = session.finalize();
  expect(
    session.replaceStylesheet({ id: '/project/Reuse.gss', source: '.a { broken }' }).committed
  ).toBe(false);
  expect(session.finalize()).toEqual(before);
  expect(classes(session, 'a')).not.toBe(classes(session, 'b'));
  expect(session.replaceStylesheet({ id: '/project/Reuse.gss', source }).committed).toBe(true);
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
  compareFresh(source);
});

const conditionalConfig = {
  conditions: {
    media: ['(min-width:1px)', '(min-width:2px)'],
    supports: ['(display:grid)'],
    container: ['(min-width:1px)']
  }
};
for (const [kind, query] of [
  ['media', '(min-width:1px)'],
  ['supports', '(display:grid)'],
  ['container', '(min-width:1px)']
]) {
  it.each([
    ['color', 'red', 'blue'],
    ['margin-left', '1px', '2px']
  ])(
    `shares pure %s in identical ${kind} chains while preserving the next competitor`,
    (property, value, other) => {
      const source = `@${kind} ${query}{.a,.alias{${property}:${value}}.b{${property}:${value}}.middle{${property}:${other}}.late{${property}:${value}}}`;
      const session = compile(source, conditionalConfig);
      expect(classes(session, 'a')).toBe(classes(session, 'b'));
      expect(classes(session, 'alias')).toBe(classes(session, 'a'));
      expect(classes(session, 'a')).not.toBe(classes(session, 'late'));
      expect(classes(session, 'middle')).toContain('--rank_2--order_2');
      expect(session.finalize().manifest.rules.map(({ value }) => value)).toEqual([
        value,
        other,
        value
      ]);
      expect(session.finalize().manifest.rules[0]!.origins).toHaveLength(2);
    }
  );
}
it('shares identical nested chains but isolates different query and nesting order', () => {
  const source =
    '@media (min-width:1px){@supports (display:grid){.a{color:red}.b{color:red}}}' +
    '@supports (display:grid){@media (min-width:1px){.c{color:red}}}' +
    '@media (min-width:2px){@supports (display:grid){.d{color:red}}}';
  const session = compile(source, conditionalConfig);
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
  expect(classes(session, 'a')).not.toBe(classes(session, 'c'));
  expect(classes(session, 'a')).not.toBe(classes(session, 'd'));
  expect(session.finalize().manifest.rules).toHaveLength(3);
});
it.each([
  '.a,.x:hover{color:red}.b{color:red}',
  '.a:hover{color:red}.b:hover{color:red}',
  '.a{color:red}.root .a{display:block}.b{color:red}',
  '.a{margin-left:1px}.b{margin-left:1px}.x{margin-inline-start:2px}',
  '.a{margin-left:1px}.b{margin-left:1px}.x{margin:var(--space)}',
  '.a{color:red}.b{color:red!important}',
  '@layer first{.a{color:red}}@layer second{.b{color:red}}'
])('retains existing barriers inside equal conditions: %s', (source) => {
  const session = compile(`@media (min-width:1px){${source}}`, {
    ...conditionalConfig,
    layers: ['first', 'second']
  });
  expect(classes(session, 'a')).not.toBe(classes(session, 'b'));
});
it('converges conditional reuse after condition edits, failure and recovery across module insertion orders', () => {
  const source =
    '@media (min-width:1px){.a{margin-left:1px}.b{margin-left:1px}.c{margin-left:2px}}';
  const changed =
    '@media (min-width:1px){.a{margin-left:1px}.c{margin-left:2px}}@media (min-width:2px){.b{margin-left:1px}}';
  const session = compile(source, conditionalConfig);
  expect(session.replaceStylesheet({ id: '/project/Other.gss', source }).committed).toBe(true);
  for (const input of [changed, source]) {
    expect(session.replaceStylesheet({ id: '/project/Reuse.gss', source: input }).committed).toBe(
      true
    );
    const clean = createGssCompilerSession({ projectRoot: '/project', ...conditionalConfig });
    for (const [id, text] of [
      ['Other.gss', source],
      ['Reuse.gss', input]
    ]) {
      expect(clean.replaceStylesheet({ id: `/project/${id}`, source: text! }).committed).toBe(true);
    }
    expect(session.finalize()).toEqual({
      ...clean.finalize(),
      generation: session.finalize().generation
    });
    expect(session.getScopeSchema('/project/Reuse.gss')).toEqual(
      clean.getScopeSchema('/project/Reuse.gss')
    );
    const before = session.finalize();
    expect(
      session.replaceStylesheet({
        id: '/project/Reuse.gss',
        source: '@media (min-width:1px){.a { broken }}'
      }).committed
    ).toBe(false);
    expect(session.finalize()).toEqual(before);
  }
  expect(classes(session, 'a')).toBe(classes(session, 'b'));
});

it('preserves conditional compatibility and unknown-property atomic sharing', () => {
  const source = '@media (min-width:1px){.a{margin-left:1px}.b{margin-left:1px}}';
  const compatible = compile(source, {
    ...conditionalConfig,
    compatibilityTargetStages: [{ chrome: '120.0' }]
  });
  expect(classes(compatible, 'a')).toBe(classes(compatible, 'b'));
  const session = createGssCompilerSession({ projectRoot: '/project', ...conditionalConfig });
  expect(
    session.replaceStylesheet({ id: '/project/Reuse.gss', source: source + '.x{future-paint:1}' })
  ).toMatchObject({ committed: true, module: { compilationMode: 'atomic' }, diagnostics: [] });
  expect(session.finalize().manifest.rules).toHaveLength(2);
  expect(session.finalize().css.match(/margin-left: 1px/g)).toHaveLength(1);
});

it.each(['development', 'production'] as const)(
  'keeps the first %s atom stable across edits and modules',
  (namingMode) => {
    const session = createPublicSession({ projectRoot: '/project', namingMode });
    const red = '.a{color:red}';
    const replace = (id: string, source: string) => {
      expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
      return session.getScopeSchema(id)!.exports.a!.selfClassName;
    };
    const first = replace('/project/A.gss', red);
    expect(replace('/project/B.gss', red + '.b{color:blue}')).toBe(first);
    expect(replace('/project/A.gss', red + '.c{color:green}')).toBe(first);
    expect(replace('/project/A.gss', red)).toBe(first);
    expect(session.finalize().manifest.rules.map((r) => [r.value, r.origins.length])).toEqual([
      ['red', 2],
      ['blue', 1]
    ]);
  }
);

it('shares two versions across standalone, pair and repeated writes in either registration order', () => {
  const modules = [
    '.a{color:red}',
    '.a{color:red}.b{color:blue}',
    '.a{color:red}.c{color:red}.b{color:blue}'
  ].map((source, i) => ({ id: `/project/${i}.gss`, source }));
  const replay = (inputs: typeof modules) => {
    const session = createPublicSession({ projectRoot: '/project' });
    for (const input of inputs) {
      expect(session.replaceStylesheet(input).committed).toBe(true);
    }
    return session;
  };
  const session = replay(modules);
  const before = session.finalize();
  expect(before.manifest.rules.map((r) => [r.value, r.origins.length])).toEqual([
    ['red', 4],
    ['blue', 2]
  ]);
  const reversed = replay([...modules].reverse());
  expect(reversed.finalize()).toEqual(before);
  const last = modules[2]!;
  expect(session.replaceStylesheet({ ...last, source: '.a{' }).committed).toBe(false);
  expect(session.finalize().css).toBe(before.css);
  session.invalidate(last.id);
  expect(session.finalize().css).toBe(before.css);
  expect(session.replaceStylesheet(last).committed).toBe(true);
  expect(session.finalize().css).toBe(before.css);
  for (const { id } of modules) {
    expect(session.getScopeSchema(id)).toEqual(reversed.getScopeSchema(id));
  }
});
