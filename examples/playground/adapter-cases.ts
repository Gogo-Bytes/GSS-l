import { createGssCompilerSession } from '@gss-l/compiler';
import { transformReactGssUsage } from '@gss-l/react';

const prefix = "import styles from './Card.gss';\n";

type AdapterCase = {
  id: string;
  title: string;
  source: string;
  contains?: string;
  diagnostic?: string;
};

const cases: readonly AdapterCase[] = [
  {
    id: 'direct',
    title: 'Zero-runtime static path inlining',
    source: '<div className={styles.card.title} />;',
    contains: 'className={"'
  },
  {
    id: 'kebab-case',
    title: 'Static bracket string key (kebab-case)',
    source: "<div className={styles['card-header']} />;",
    contains: 'className={"'
  },
  {
    id: 'composition',
    title: 'Nested className expression, external class untouched',
    source: "<div className={cx(styles.card, 'external')} />;",
    contains: ", 'external')"
  },
  {
    id: 'direct-alias',
    title: 'Immutable direct alias folded to string',
    source:
      'const card = styles.card; const view = <div className={card}><h2 className={card.title} /></div>;',
    contains: 'const card = "'
  },
  {
    id: 'conditional-alias',
    title: 'Conditional branch folded to strings',
    source:
      'const branch = active ? styles.card : styles.panel; const view = <div className={branch} />;',
    contains: 'active ? "'
  },
  {
    id: 'mixed-alias',
    title: 'Mixed scope and external string branch works cleanly',
    source:
      "const branch = active ? styles.card : 'external'; const view = <div className={branch} />;",
    contains: ": 'external'"
  },
  {
    id: 'mutable-string',
    title: 'Mutable string variable reassigned with static paths',
    source:
      'let cls = styles.card; if (active) cls = styles.panel; const view = <div className={cls} />;',
    contains: 'let cls = "'
  },
  {
    id: 'self-child',
    title: 'Authored child named self',
    source: '<div className={styles.card.self} />;',
    contains: 'className={"'
  },
  {
    id: 'cross-module-warning',
    title: 'Same-element cross-module composition warning',
    source:
      "import other from './Other.gss'; const view = <div className={[styles.card, other.badge].join(' ')} />;",
    diagnostic: 'GSS2107'
  },
  {
    id: 'unknown-path',
    title: 'Unknown static path replaced with "" + non-blocking warning',
    source: '<div className={styles.missing} />;',
    contains: 'className={""}',
    diagnostic: 'GSS2001'
  },
  {
    id: 'dynamic-index-error',
    title: 'Dynamic variable key rejected in zero-runtime mode',
    source: '<div className={styles[variant]} />;',
    diagnostic: 'GSS2002'
  }
];

export function transformPlaygroundCases() {
  const session = createGssCompilerSession({ projectRoot: '/playground' });
  const result = session.replaceStylesheet({
    id: '/playground/Card.gss',
    source:
      '.card { padding: 8px; } .card .self { display: block; } .card .title { color: red; } .panel .title { color: blue; } .card-header { font-weight: bold; }'
  });
  const other = session.replaceStylesheet({
    id: '/playground/Other.gss',
    source: '.badge { color: blue; }'
  });
  if (!result.committed || !other.committed) {
    throw new Error('Invalid Adapter fixture schema');
  }
  return cases.map((entry) => {
    const source = prefix + entry.source;
    const transformed = transformReactGssUsage({
      id: '/playground/Case.tsx',
      source,
      resolveScopeSchema: (id) =>
        id === './Other.gss' ? other.module!.scopeSchema : result.module!.scopeSchema
    });
    const hasDiag = entry.diagnostic
      ? transformed.diagnostics.some((diagnostic) => diagnostic.code === entry.diagnostic)
      : transformed.diagnostics.length === 0;
    const hasContains = entry.contains ? transformed.code.includes(entry.contains) : true;
    const passed = hasDiag && hasContains;
    if (!passed) {
      throw new Error(`Adapter fixture ${entry.id} failed: ${JSON.stringify(transformed)}`);
    }
    return { ...entry, source, level: 'react-transform-only' as const, passed, ...transformed };
  });
}
