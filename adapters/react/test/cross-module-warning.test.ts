import { createGssCompilerSession } from '@gss-l/compiler';
import { expect, it } from 'vitest';
import { transformReactGssUsage } from '../src/index.js';

function fixture(expression: string) {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  for (const [id, source] of [
    ['/project/Card.gss', '.card { color: red; } .panel { padding: 1px; }'],
    ['/project/Other.gss', '.other { color: blue; }']
  ]) {
    expect(session.replaceStylesheet({ id: id!, source: source! }).committed).toBe(true);
  }
  const source = `import styles from './Card.gss';\nimport other from './Other.gss';\nimport duplicate from './same-card.gss';\nconst view = <div className={${expression}} />;`;
  const result = transformReactGssUsage({
    id: '/project/View.tsx',
    source,
    resolveScopeSchema: (id) =>
      session.getScopeSchema(id === './Other.gss' ? '/project/Other.gss' : '/project/Card.gss')
  });
  return { result, source, session };
}

it('warns once for definite same-node module composition while folding strings', () => {
  const { result, source, session } = fixture(
    "styles.card + ' ' + other.other + ' ' + styles.panel"
  );
  expect(result.diagnostics).toEqual([
    {
      code: 'GSS2107',
      severity: 'warning',
      phase: 'transform',
      id: '/project/View.tsx',
      reason: 'cross-module-class-composition',
      message:
        'Same-element className composition from multiple GSS modules is unsupported; there is no cross-module precedence guarantee.',
      suggestion: 'Use scopes from one GSS module on this element.',
      range: { start: source.indexOf('className='), end: source.indexOf(' />;') }
    }
  ]);
  const cardCls = session.getScopeSchema('/project/Card.gss')!.exports.card!.selfClassName;
  const otherCls = session.getScopeSchema('/project/Other.gss')!.exports.other!.selfClassName;
  expect(result.code).toContain(JSON.stringify(cardCls));
  expect(result.code).toContain(JSON.stringify(otherCls));
  expect(result.map.sourcesContent).toEqual([source]);

  const withoutIdentity = transformReactGssUsage({
    id: '/project/View.tsx',
    source,
    resolveScopeSchema: (id) => ({
      exports: session.getScopeSchema(
        id === './Other.gss' ? '/project/Other.gss' : '/project/Card.gss'
      )!.exports
    })
  });
  expect(withoutIdentity.diagnostics).toEqual([]);
});

it.each([
  "(styles.card satisfies string) + ' ' + (other.other as string)",
  '`external ${styles.card} ${other.other}`',
  "[styles.card, other.other, 'external'].join(' ')"
])('warns for known simultaneous composition %s and inlines strings', (expression) => {
  const { result, source } = fixture(expression);
  expect(result.diagnostics.map(({ code, severity }) => [code, severity])).toEqual([
    ['GSS2107', 'warning']
  ]);
  expect(result.map.sourcesContent).toEqual([source]);
});

it.each([
  "styles.card + ' ' + styles.panel",
  "styles.card + ' ' + duplicate.card",
  "styles.card + ' external'",
  'active ? styles.card : other.other',
  "(active ? styles.card : other.other) + ' external'",
  "(active && styles.card) + ' ' + other.other",
  'cx(styles.card, other.other)',
  'choose(styles.card, other.other)',
  "[styles.card, other.other, dynamic].join(' ')",
  "[styles.card, other.other, ...rest].join(' ')",
  "[styles.card, other.other, call()].join(' ')",
  "[styles.card, other.other].join(',')",
  "[styles.card, other.other].filter(Boolean).join(' ')",
  '<><div className={styles.card} /><div className={other.other} /></>'
])('does not infer definite cross-module co-occurrence for %s', (expression) => {
  expect(fixture(expression).result.diagnostics).toEqual([]);
});

it('does not guess identities for schema callers without moduleId', () => {
  const source =
    "import a from './a.gss'; import b from './b.gss'; const view = <div className={[a.card, b.card].join(' ')} />;";
  const result = transformReactGssUsage({
    id: '/View.tsx',
    source,
    resolveScopeSchema: () => ({ exports: { card: { selfClassName: 'c', targets: {} } } })
  });
  expect(result.diagnostics).toEqual([]);
  expect(result.code).toContain('["c", "c"].join(\' \')');
});

it.each(['Component', 'UI.Component'])(
  'does not infer DOM forwarding through opaque %s components',
  (tag) => {
    const { source, session } = fixture("styles.card + ' ' + other.other");
    const componentSource = source.replace('<div ', `<${tag} `);
    const result = transformReactGssUsage({
      id: '/project/View.tsx',
      source: componentSource,
      resolveScopeSchema: (id) =>
        session.getScopeSchema(id === './Other.gss' ? '/project/Other.gss' : '/project/Card.gss')
    });
    expect(result.diagnostics).toEqual([]);
  }
);
