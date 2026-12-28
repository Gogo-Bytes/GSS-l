import type { ScopeSchema } from '@gss-l/compiler';
import { describe, expect, it } from 'vitest';
import { transformReactGssUsage } from '../src/index.js';

const cardScope: ScopeSchema = {
  moduleId: 'src/Card.gss',
  exports: {
    card: {
      selfClassName: 'card-class',
      targets: {
        icon: { selfClassName: 'icon-class', targets: {} },
        title: { selfClassName: 'title-class', targets: {} }
      }
    },
    'card-header': {
      selfClassName: 'header-class',
      targets: {
        'sub-title': { selfClassName: 'sub-title-class', targets: {} }
      }
    },
    panel: {
      selfClassName: 'panel-class',
      targets: { title: { selfClassName: 'panel-title-class', targets: {} } }
    }
  }
};

describe('transformReactGssUsage (V2 Zero-Runtime)', () => {
  it('inlines static GSS paths to string literals and strips runtime import bindings', () => {
    const result = transformReactGssUsage({
      id: '/project/src/Card.tsx',
      source: `import styles from './Card.gss';\nexport const Card = () => <div className={styles.card}><h2 className={styles.card.title} /></div>;`,
      resolveScopeSchema(importId) {
        return importId === './Card.gss' ? cardScope : undefined;
      }
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.code).toBe(
      `import "./Card.gss";\nexport const Card = () => <div className={"card-class"}><h2 className={"title-class"} /></div>;`
    );
    expect(result.map).toBeDefined();
  });

  it('inlines static bracket string keys (kebab-case CSS classes) instead of leaking runtime objects', () => {
    const result = transformReactGssUsage({
      id: '/project/src/Card.tsx',
      source: `import styles from './Card.gss';\nexport const Header = () => <header className={styles['card-header']}><span className={styles["card-header"][\`sub-title\`]} /></header>;`,
      resolveScopeSchema: () => cardScope
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.code).toContain('className={"header-class"}');
    expect(result.code).toContain('className={"sub-title-class"}');
    expect(result.code).not.toContain('styles');
  });

  it('folds immutable const aliases and nested member reads on const aliases to strings', () => {
    const result = transformReactGssUsage({
      id: '/project/Card.tsx',
      source: `import styles from './Card.gss';
const card = styles.card;
export const View = () => <div className={card}><span className={card.title} /></div>;`,
      resolveScopeSchema: () => cardScope
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.code).toContain('const card = "card-class";');
    expect(result.code).toContain('<div className={card}><span className={"title-class"} /></div>');
  });

  it('erases chained module aliases and rejects a bare escape at its use', () => {
    const transform = (expression: string) =>
      transformReactGssUsage({
        id: '/project/Card.tsx',
        source: `import styles from './Card.gss'; const first = styles as typeof styles; const second = first!; render(${expression});`,
        resolveScopeSchema: () => cardScope
      });
    const valid = transform('(second satisfies typeof second).card.title');
    expect(valid.diagnostics).toEqual([]);
    expect(valid.code).toContain('render("title-class")');
    expect(valid.code).not.toMatch(/first|second|styles/);
    const escape = transform('second');
    expect(escape.diagnostics).toMatchObject([{ code: 'GSS2002' }]);
    expect(escape.code).toContain('const second = first!');
  });

  it('resolves aliases by binding across closures and transparent TypeScript expressions', () => {
    const result = transformReactGssUsage({
      id: '/project/Card.tsx',
      source: `import styles from './Card.gss';
function view() {
  const copy = card satisfies string;
  const alias = copy;
  return [alias.title, alias?.['icon'], (alias as string).missing];
}
const card = styles.card;
function local(card: any) { const alias = card; return alias.title; }`,
      resolveScopeSchema: () => cardScope
    });
    expect(result.code).toContain('return ["title-class", "icon-class", ""]');
    expect(result.code).toContain('return alias.title;');
    expect(result.diagnostics.map((d) => d.code)).toEqual(['GSS2001']);
  });

  it.each([
    'alias[key]',
    'styles = x',
    'styles.card = x',
    '<styles.Card></styles.Card>',
    'alias.title++',
    'delete styles.card',
    '({ x: styles.card } = obj)',
    '[styles.card] = list',
    'for (styles.card of list) {}',
    '(styles.card as any) ||= x'
  ])('rejects unsupported access without emitting invalid code in %s', (expression) => {
    const source = `import styles from './Card.gss'; const card = styles.card; const alias = card; ${expression}`;
    const result = transformReactGssUsage({
      id: '/project/Card.tsx',
      source,
      resolveScopeSchema: () => cardScope
    });
    expect(result.diagnostics).toMatchObject([{ code: 'GSS2002', severity: 'error' }]);
    expect(result.code).toContain(expression);
  });

  it('inlines reads inside assignment keys and defaults', () => {
    const result = transformReactGssUsage({
      id: '/project/Card.tsx',
      source: `import styles from './Card.gss'; obj[styles.card] = 1; ({ [styles.card]: x = styles.panel } = obj);`,
      resolveScopeSchema: () => cardScope
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.code).toContain(
      'obj["card-class"] = 1; ({ ["card-class"]: x = "panel-class" } = obj)'
    );
  });

  it('allows mutable string variables and mixed scope/external conditional branches naturally', () => {
    const result = transformReactGssUsage({
      id: '/project/App.tsx',
      source: `import styles from './Card.gss';
export function App({ active }: { active: boolean }) {
  let cls = styles.card;
  if (active) cls = styles.panel;
  const mixed = active ? styles.card.title : 'plain-external';
  return <div className={cls}><span className={mixed} /></div>;
}`,
      resolveScopeSchema: () => cardScope
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.code).toContain('let cls = "card-class";');
    expect(result.code).toContain('if (active) cls = "panel-class";');
    expect(result.code).toContain('const mixed = active ? "title-class" : \'plain-external\';');
  });

  it('replaces unknown static paths with "" and emits a non-blocking GSS2001 warning', () => {
    const result = transformReactGssUsage({
      id: '/project/Card.tsx',
      source: `import styles from './Card.gss';\nexport const Card = () => <div className={styles.card.titel} />;`,
      resolveScopeSchema: () => cardScope
    });

    expect(result.code).toBe(
      `import "./Card.gss";\nexport const Card = () => <div className={""} />;`
    );
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'GSS2001',
        severity: 'warning',
        reason: 'unknown-style-path'
      })
    ]);
  });

  it('rejects dynamic variable bracket access and bare module escape with GSS2002 error', () => {
    const dynamicAccess = transformReactGssUsage({
      id: '/project/Card.tsx',
      source: `import styles from './Card.gss';\nexport const Card = ({ key }: { key: string }) => <div className={styles[key]} />;`,
      resolveScopeSchema: () => cardScope
    });
    expect(dynamicAccess.diagnostics).toEqual([
      expect.objectContaining({
        code: 'GSS2002',
        severity: 'error',
        reason: 'dynamic-style-access'
      })
    ]);

    const bareEscape = transformReactGssUsage({
      id: '/project/Card.tsx',
      source: `import styles from './Card.gss';\nconsole.log(styles);`,
      resolveScopeSchema: () => cardScope
    });
    expect(bareEscape.diagnostics).toEqual([
      expect.objectContaining({
        code: 'GSS2002',
        severity: 'error',
        reason: 'dynamic-style-access'
      })
    ]);
  });

  it('rewrites typeof styles.card in TS type queries to string so stripped imports stay valid TypeScript', () => {
    const source = `import styles from './Card.gss';
type Props = { scope: typeof styles.card };
export function Child({ scope }: Props) {
  return <div className={scope} />;
}
export const Parent = () => <Child scope={styles.card} />;`;

    const result = transformReactGssUsage({
      id: '/project/Card.tsx',
      source,
      resolveScopeSchema: () => cardScope
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.code).toContain('import "./Card.gss";');
    expect(result.code).toContain('type Props = { scope: string };');
    expect(result.code).toContain('<Child scope={"card-class"} />');
  });

  it('does not rewrite a local variable that shadows a GSS import', () => {
    const source = `import styles from './Card.gss';
export function Local() {
  const styles = { card: 'local-only' };
  return <div className={styles.card} />;
}
export const Global = () => <div className={styles.card} />;`;

    const result = transformReactGssUsage({
      id: '/project/Card.tsx',
      source,
      resolveScopeSchema: () => cardScope
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.code).toContain('<div className={styles.card} />');
    expect(result.code).toContain('<div className={"card-class"} />');
  });
});
