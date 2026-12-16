import { createGssCompilerSession, type GssSourceAdapter } from '@gss-l/compiler';
import { expect, it } from 'vitest';
import { react } from '../src/index.js';

it('discovers GSS imports with fast pre-filtering and inlines zero-runtime strings', () => {
  const adapter: GssSourceAdapter = react();
  const input = {
    id: '/project/Card.tsx',
    source: `import styles from './Card.gss';
import './reset.css';
const misleading = "import nope from './fake.gss'";
export const Card = () => <div className={styles.card} />;`
  };
  expect(adapter.supports(input.id)).toBe(true);
  expect(adapter.supports('/project/Card.gss')).toBe(false);
  expect(
    adapter.discoverImports({ id: '/project/Plain.ts', source: 'export const x = 1;' })
  ).toEqual([]);
  expect(adapter.discoverImports(input)).toEqual(['./Card.gss']);

  const result = adapter.transform({
    ...input,
    resolveScopeSchema: () => ({
      moduleId: 'Card.gss',
      exports: { card: { selfClassName: 'red', targets: {} } }
    })
  });
  expect(result.code).toContain('import "./Card.gss";');
  expect(result.code).toContain('className={"red"}');
  expect(result.diagnostics).toEqual([]);
  expect(result.map?.sourcesContent).toEqual([input.source]);
});

it('accepts TS angle assertions when discovering and inlining a GSS import', () => {
  const adapter = react();
  const input = {
    id: '/project/main.ts',
    source: `import styles from './Card.gss';
    document.title = String(<number>123); document.body.className = styles.card;`
  };
  expect(adapter.discoverImports(input)).toEqual(['./Card.gss']);
  const result = adapter.transform({
    ...input,
    resolveScopeSchema: () => ({
      moduleId: 'Card.gss',
      exports: { card: { targets: {}, selfClassName: 'red' } }
    })
  });
  expect(result.diagnostics).toEqual([]);
  expect(result.code).toContain('className = "red"');
});

it('ignores declaration-level type imports without skipping runtime imports', () => {
  const adapter = react();
  const input = {
    id: '/project/main.ts',
    source: `import type S from './Absent.gss';
    import type * as Types from './Types.gss'; import './SideEffect.gss';
    import styles from './Card.gss'; export type T = typeof S; document.body.className = styles.card;`
  };
  expect(adapter.discoverImports(input)).toEqual(['./SideEffect.gss', './Card.gss']);
  const requested: string[] = [];
  const result = adapter.transform({
    ...input,
    resolveScopeSchema(moduleId) {
      requested.push(moduleId);
      return { moduleId, exports: { card: { targets: {}, selfClassName: 'red' } } };
    }
  });
  expect(requested).toEqual(['./SideEffect.gss', './Card.gss']);
  expect(result.diagnostics).toEqual([]);
  expect(result.code).toContain('className = "red"');
});

it('fails closed when a discovered GSS import has no ScopeSchema', () => {
  const result = react().transform({
    id: '/project/Card.tsx',
    source: `import styles from './Card.gss'; export const Card = () => <div className={styles.card} />;`,
    resolveScopeSchema: () => undefined
  });
  expect(result.diagnostics).toEqual([
    expect.objectContaining({
      severity: 'error',
      reason: 'missing-scope-schema'
    })
  ]);
});

it('inlines parent, self child, kebab-case and special names to exact strings with zero runtime object needed', () => {
  const session = createGssCompilerSession({ projectRoot: '/project' });
  const { module, diagnostics } = session.replaceStylesheet({
    id: '/project/Card.gss',
    source:
      '.card { color: red } .card .self { color: blue } .card .item { width: 1px } ' +
      '.self { height: 2px } .\\$class { opacity: 0.5 } .card .\\$other { display: block } .card-header { margin: 0 }'
  });
  expect(diagnostics).toEqual([]);
  const exprs = [
    'styles.card',
    'styles.card.self',
    'styles.card.item',
    'styles.self',
    'styles.$class',
    'styles.card.$other',
    "styles['card-header']"
  ];
  const result = react().transform({
    id: '/project/Card.js',
    source: `import styles from './Card.gss';\nconst classes = [${exprs.join(', ')}];`,
    resolveScopeSchema: () => module!.scopeSchema
  });
  expect(result.diagnostics).toEqual([]);
  expect(result.code).not.toContain('styles');
  const evaluate = new Function(`${result.code.slice(result.code.indexOf('\n'))}\nreturn classes;`);
  const values = evaluate();
  const roots = module!.scopeSchema.exports;
  const card = roots.card!;
  expect(values).toEqual([
    card.selfClassName,
    card.targets.self!.selfClassName,
    card.targets.item!.selfClassName,
    roots.self!.selfClassName,
    roots.$class!.selfClassName,
    card.targets.$other!.selfClassName,
    roots['card-header']!.selfClassName
  ]);
  expect(new Set(values).size).toBe(exprs.length);
});
