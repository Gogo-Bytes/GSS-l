import { createGssCompilerSession, type GssCompilerConfig } from '@gss-l/compiler';

type Case = {
  id: string;
  family: string;
  title: string;
  source: string;
  config?: Omit<GssCompilerConfig, 'projectRoot'>;
  expected: 'atomic' | 'preserved' | 'rejected';
  diagnostic?: string;
};

const atomic = (id: string, family: string, title: string, source: string): Case => ({
  id,
  family,
  title,
  source,
  expected: 'atomic'
});

export const compilerCases: readonly Case[] = [
  atomic(
    'ownership-nesting',
    'selector syntax',
    'Local ownership paths and standard nesting',
    '.card { color: red; & .title { color: blue; } }'
  ),
  atomic(
    'selector-list',
    'selector syntax',
    'Selector lists as independent branches',
    '.card, .other { color: red; }'
  ),
  atomic(
    'nested-selector-list',
    'selector syntax',
    'Nested selector list distributes local branches cleanly',
    '.card, .other { color: red; & .title { color: blue; } }'
  ),
  atomic(
    'bare-tags-and-global',
    'selector syntax',
    'Top-level global rules and bare-tag descendants without :global()',
    'body { margin: 0; } .card p { line-height: 1.6; } .card > ul > li:first-child { font-weight: 700; }'
  ),
  ...['hover', 'focus', 'focus-visible', 'focus-within', 'active', 'disabled', 'checked'].flatMap(
    (state) => [
      atomic(
        `state-${state}`,
        'pseudo states',
        `Current :${state}`,
        `.demo:${state} { color: red; }`
      ),
      atomic(
        `ancestor-${state}`,
        'pseudo states',
        `Ancestor :${state}`,
        `.root:${state} .demo { color: red; }`
      )
    ]
  ),
  ...[
    'before',
    'after',
    'placeholder',
    'marker',
    'file-selector-button',
    'backdrop',
    'first-line',
    'first-letter',
    'selection'
  ].map((pseudo) =>
    atomic(
      `pseudo-${pseudo}`,
      'pseudo-elements',
      `::${pseudo} atomic emission`,
      `.demo::${pseudo} { color: red; }`
    )
  ),
  ...['>', '+', '~'].map((edge, index) =>
    atomic(
      `relation-${index}`,
      'runtime relations',
      `Runtime ${edge} with ownership suffix`,
      `.root .source ${edge} .target .icon { color: red; }`
    )
  ),
  atomic(
    'equality-attributes',
    'selector syntax',
    'Current/ancestor data, ARIA and operator attributes',
    '.demo[data-mode^="ready" i] { color: red; } .root[aria-expanded="true"] .child { color: blue; }'
  ),
  ...['not', 'is', 'where'].map((name) =>
    atomic(
      `functional-${name}`,
      'functional selectors',
      `:${name} with state/attribute branches`,
      `.demo:${name}(:hover, [data-ready="yes"]) { color: red; }`
    )
  ),
  atomic(
    'observed-relations',
    'functional selectors',
    ':has local, relative, residual and external observations',
    '.a:has(.error) { color: red; } .b:has(> button) { color: blue; } .c:has(:global(.external)) { color: green; }'
  ),
  atomic(
    'external-targets',
    'external integration',
    'Anchored external class compound',
    '.editor :global(.external.focused) { color: red; }'
  ),
  atomic(
    'external-tag',
    'external integration',
    'Anchored external tag target',
    '.buttons button { color: blue; }'
  ),
  atomic(
    'external-attribute',
    'external integration',
    'Anchored external exact-value attribute',
    '.labels [data-ready="yes"] { color: green; }'
  ),
  atomic(
    'same-node-global',
    'external integration',
    'External class condition on an owned node',
    '.editor { color: blue; } .editor:global(.focused) { color: red; }'
  ),
  {
    ...atomic(
      'conditions-layers',
      'Compiler configuration',
      'Optional custom layer and condition ordering',
      '@layer framework.base { @media (min-width: 400px) { .media { color: red; } } } @supports (display: grid) { .supports { display: grid; } } @container panel (min-width: 200px) { .size { color: blue; } }'
    ),
    config: {
      layers: ['framework.base', 'framework.utilities'],
      conditions: {
        media: ['(min-width: 400px)'],
        supports: ['(display: grid)'],
        container: ['panel (min-width: 200px)']
      }
    }
  },
  atomic(
    'zero-config-media',
    'Compiler configuration',
    'Zero-config responsive @media sorting without registration',
    '@media (min-width: 1024px) { .demo { width: 960px; } } @media (min-width: 640px) { .demo { width: 600px; } }'
  ),
  atomic(
    'session-lifecycle',
    'session and output',
    'Replace / shared-owner invalidate / rollback / clean convergence / final cleanup',
    '.demo { color: blue; }'
  ),
  atomic(
    'identity-paths',
    'session and output',
    'Unicode and escaped-dot ownership identities remain distinct',
    '.a\\\\.b { color: red; } .a .b { color: blue; } .café { color: green; }'
  ),
  atomic(
    'importance-effects',
    'declarations',
    'Shorthand/longhand winners and importance',
    '.demo { margin: 8px; margin-left: 16px !important; padding-left: 4px; padding: 2px; }'
  ),
  atomic(
    'universal-unknown-property',
    'declarations',
    'Future and unregistered CSS properties atomize directly without fallback',
    '.demo { future-property: 1; -webkit-line-clamp: 2; color: red; }'
  ),
  atomic(
    'declaration-fallback',
    'declarations',
    'Adjacent and non-adjacent alternatives preserve cascade order',
    '.demo { display: block; display: flex; } .reset { color: red; all: unset; color: blue; }'
  ),
  atomic(
    'coactive-states',
    'declarations',
    'Coactive equal-specificity states resolve via ordered slots without blocking',
    '.demo:hover { color: red; } .demo:focus { color: blue; }'
  ),
  atomic(
    'effect-box-shadow',
    'property-effect inventory',
    'Box shadow remains independent of border and background',
    '.demo { box-shadow: 0 3px 10px #20342e08; border: 1px solid blue; background: white; }'
  ),
  atomic(
    'custom-property-resource',
    'resources',
    'Opaque var(), native inheritance and global registration',
    '@property --playground-tone { syntax: "<color>"; inherits: true; initial-value: red; } .demo { --playground-tone: blue; color: var(--playground-tone); }'
  ),
  atomic(
    'font-face',
    'resources',
    'Global font descriptor/source order',
    '@font-face { font-family: "Playground"; src: local("Arial"), url(data:font/woff2;base64,AA==) format("woff2"); font-weight: 400; } .demo { font-family: "Playground"; }'
  ),
  atomic(
    'keyframes',
    'resources',
    'Authored keyframe names in shorthand and longhand declarations',
    '@keyframes pulse { from { opacity: 0; } to { opacity: 1; } } .demo { animation: pulse 2s linear; } .other { animation-name: pulse; }'
  ),
  atomic(
    'conditional-keyframes',
    'resources',
    'Zero-config media-scoped keyframes',
    '@media (max-width: 399px) { @keyframes pulse { from { opacity: 0; } to { opacity: 0.5; } } } @media (min-width: 400px) { @keyframes pulse { from { opacity: 0.5; } to { opacity: 1; } } } .demo { animation-name: pulse; }'
  ),
  {
    ...atomic(
      'compatibility',
      'Compiler configuration',
      'Host-resolved target stages and indivisible physical sequence',
      '.demo { display: flex; }'
    ),
    config: { compatibilityTargetStages: [{ safari: '6' }] }
  },
  atomic(
    'local-compound',
    'selector syntax',
    'Two local markers on the same element',
    '.demo.selected { color: red; }'
  ),
  atomic(
    'logical-physical-overlap',
    'declarations',
    'Same-rule logical and physical longhands use deterministic order',
    '.demo { margin-left: 1px; margin-inline-start: 2px; }'
  ),
  atomic(
    'multiple-runtime-witnesses',
    'runtime relations',
    'Multiple native runtime relations pass through markers',
    '.a + .b .c > .d { color: red; }'
  ),
  {
    id: 'syntax-error-rollback',
    family: 'safety boundaries',
    title: 'Malformed CSS syntax rejects cleanly and retains last-known-good snapshot',
    source: '.demo { color: red;',
    expected: 'rejected',
    diagnostic: 'GSS1001'
  }
];

export function compilePlaygroundCases() {
  return compilerCases.map((entry) => {
    const session = createGssCompilerSession({ projectRoot: '/playground', ...entry.config });
    session.replaceStylesheet({
      id: '/playground/Case.gss',
      source: '.baseline { color: green; }'
    });
    const before = session.finalize();
    const result = session.replaceStylesheet({ id: '/playground/Case.gss', source: entry.source });
    const snapshot = session.finalize();
    const actual = result.committed ? result.module!.compilationMode : 'rejected';
    const rollback = result.committed ? null : JSON.stringify(before) === JSON.stringify(snapshot);
    const passed =
      actual === entry.expected &&
      rollback !== false &&
      (!entry.diagnostic ||
        result.diagnostics.some((diagnostic) => diagnostic.code === entry.diagnostic));
    if (!passed) {
      throw new Error(
        `Playground case ${entry.id}: expected ${entry.expected}, got ${actual}; ${JSON.stringify(result.diagnostics)}`
      );
    }
    return {
      ...entry,
      level: 'compiler-only' as const,
      committed: result.committed,
      passed,
      rollback,
      diagnostics: result.diagnostics,
      module: result.module,
      snapshot,
      lifecycle: entry.id === 'session-lifecycle' ? lifecycleEvidence() : undefined
    };
  });
}

function lifecycleEvidence() {
  const session = createGssCompilerSession({ projectRoot: '/playground' });
  const red = '.demo { color: red; }';
  const blue = '.demo { color: blue; }';
  session.replaceStylesheet({ id: '/playground/A.gss', source: red });
  session.replaceStylesheet({ id: '/playground/B.gss', source: red });
  const shared = session.finalize();
  session.invalidate('/playground/A.gss');
  const oneOwner = session.finalize();
  const rejected = session.replaceStylesheet({
    id: '/playground/B.gss',
    source: '.demo { color: red;'
  });
  const rollback =
    !rejected.committed && JSON.stringify(oneOwner) === JSON.stringify(session.finalize());
  session.replaceStylesheet({ id: '/playground/B.gss', source: blue });
  const updated = session.finalize();
  const clean = createGssCompilerSession({ projectRoot: '/playground' });
  clean.replaceStylesheet({ id: '/playground/B.gss', source: blue });
  const converged =
    JSON.stringify({ ...updated, generation: 0 }) ===
    JSON.stringify({ ...clean.finalize(), generation: 0 });
  session.invalidate('/playground/B.gss');
  const empty = session.finalize();
  const checks = {
    sharedRule: shared.manifest.rules.length === 1,
    firstOwnerRemoval: oneOwner.css === shared.css,
    rollback,
    noStaleRed: !updated.css.includes('color: red;') && updated.css.includes('color: blue;'),
    converged,
    finalCleanup: empty.css === '' && empty.manifest.modules.length === 0
  };
  if (Object.values(checks).some((passed) => !passed)) {
    throw new Error(`Session lifecycle failed: ${JSON.stringify(checks)}`);
  }
  return { checks, shared, oneOwner, updated, empty };
}
