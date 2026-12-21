import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { createGssCompilerSession } from '../src/index.js';

function createDesignSystemModules(): readonly { id: string; source: string }[] {
  const modules: { id: string; source: string }[] = [
    {
      id: '/app/src/styles/reset.gss',
      source: `
        @layer reset, tokens, components, utilities;

        @layer reset {
          *, *::before, *::after {
            box-sizing: border-box;
          }
          body {
            margin: 0;
            font-family: system-ui, -apple-system, sans-serif;
            background: var(--bg-canvas);
            color: var(--fg-primary);
          }
        }

        @property --accent-hue {
          syntax: '<number>';
          inherits: true;
          initial-value: 220;
        }

        @layer tokens {
          :root {
            --bg-canvas: #ffffff;
            --surface: #f8fafc;
            --fg-primary: #0f172a;
            --border-subtle: #e2e8f0;
          }
          [data-theme="dark"] {
            --bg-canvas: #0b1120;
            --surface: #1e293b;
            --fg-primary: #f8fafc;
            --border-subtle: #334155;
          }
        }
      `
    }
  ];

  // Generate 24 realistic UI components sharing layout, spacing, typography, states, media & container queries.
  const componentNames = [
    'Button',
    'Badge',
    'Card',
    'Dialog',
    'Drawer',
    'Dropdown',
    'Field',
    'Input',
    'Menu',
    'Navbar',
    'Notice',
    'Pagination',
    'Panel',
    'Popover',
    'Progress',
    'Select',
    'Sidebar',
    'Skeleton',
    'Switch',
    'Table',
    'Tabs',
    'Tag',
    'Toast',
    'Tooltip'
  ];

  for (const [index, name] of componentNames.entries()) {
    const accent = index % 3 === 0 ? '#2563eb' : index % 3 === 1 ? '#059669' : '#7c3aed';
    modules.push({
      id: `/app/src/components/${name}.gss`,
      source: `
        @layer components {
          .root {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 12px 16px;
            border-radius: 8px;
            border: 1px solid var(--border-subtle);
            background: var(--surface);
            color: var(--fg-primary);
            transition: background-color 150ms ease, border-color 150ms ease;
            container-type: inline-size;

            &:hover {
              border-color: ${accent};
            }

            &:focus-visible {
              outline: 2px solid ${accent};
              outline-offset: 2px;
            }

            &[data-state="open"] {
              background: var(--bg-canvas);
            }

            &:has(> .check:checked) {
              border-color: ${accent};
            }

            & .header {
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 8px;
              font-weight: 600;
            }

            & .body {
              display: flex;
              flex-direction: column;
              gap: 4px;
              line-height: 1.5;

              & p {
                margin: 0;
              }
            }

            @media (min-width: 768px) {
              padding: 16px 20px;
              gap: 12px;
            }

            @media (min-width: 1024px) {
              padding: 20px 24px;
            }

            @container (min-width: 420px) {
              flex-direction: row;
            }
          }
        }
      `
    });
  }

  return modules;
}

describe('V2 real-world multi-file stress, atomic reuse, and modern CSS parity', () => {
  it('achieves high cross-file atomic reuse and significant CSS compression across 25 stylesheets', () => {
    const modules = createDesignSystemModules();
    const session = createGssCompilerSession({ projectRoot: '/app', namingMode: 'production' });

    let totalAuthoredBytes = 0;
    for (const mod of modules) {
      totalAuthoredBytes += Buffer.byteLength(mod.source, 'utf8');
      const result = session.replaceStylesheet({ id: mod.id, source: mod.source });
      expect(
        result.committed,
        `Failed to commit ${mod.id}: ${JSON.stringify(result.diagnostics)}`
      ).toBe(true);
      expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(result.diagnostics.filter((d) => d.severity === 'warning')).toEqual([]);
    }

    const snapshot = session.finalize();
    const emittedBytes = Buffer.byteLength(snapshot.css, 'utf8');

    // Cross-file atomic deduplication must dramatically compress 25 repetitive component stylesheets
    // even before downstream CSS minification (unminified output is well under 35% of authored bytes).
    expect(emittedBytes).toBeLessThan(totalAuthoredBytes * 0.35);

    // Sub-linear scaling check: adding 16 more components (3x total component count) should grow
    // emitted CSS by well under 2x because shared atomic rules (including nested paths) are emitted once.
    const smallSession = createGssCompilerSession({
      projectRoot: '/app',
      namingMode: 'production'
    });
    for (const mod of modules.slice(0, 9)) {
      smallSession.replaceStylesheet({ id: mod.id, source: mod.source });
    }
    const smallBytes = Buffer.byteLength(smallSession.finalize().css, 'utf8');
    expect(emittedBytes).toBeLessThan(smallBytes * 2.0);

    // Identical base declarations across distinct components (Button vs Card) must share atomic tokens.
    const buttonRootClasses = new Set(
      (session.getScopeSchema('/app/src/components/Button.gss')?.exports.root?.selfClassName ?? '')
        .split(/\s+/)
        .filter(Boolean)
    );
    const cardRootClasses = new Set(
      (session.getScopeSchema('/app/src/components/Card.gss')?.exports.root?.selfClassName ?? '')
        .split(/\s+/)
        .filter(Boolean)
    );
    const sharedClasses = [...buttonRootClasses].filter((cls) => cardRootClasses.has(cls));
    // display, align-items, gap, padding, border-radius, border, background, color, transition, container-type, media, container...
    expect(sharedClasses.length).toBeGreaterThanOrEqual(10);

    // Nested path rules (`.root .header`) across distinct components also share atomic classes.
    const buttonHeaderClasses = new Set(
      (
        session.getScopeSchema('/app/src/components/Button.gss')?.exports.root?.targets.header
          ?.selfClassName ?? ''
      )
        .split(/\s+/)
        .filter(Boolean)
    );
    const cardHeaderClasses = new Set(
      (
        session.getScopeSchema('/app/src/components/Card.gss')?.exports.root?.targets.header
          ?.selfClassName ?? ''
      )
        .split(/\s+/)
        .filter(Boolean)
    );
    const sharedHeaderClasses = [...buttonHeaderClasses].filter((cls) =>
      cardHeaderClasses.has(cls)
    );
    expect(sharedHeaderClasses.length).toBeGreaterThanOrEqual(4);

    // Pure global rules & @property registration survive intact alongside atomic rules.
    expect(snapshot.css).toContain('*, *::before, *::after');
    expect(snapshot.css).toContain('@property --accent-hue');
    expect(snapshot.css).toContain('[data-theme="dark"]');
    expect(snapshot.css).toContain('@layer reset');
    expect(snapshot.css).toContain('@layer components');
  });

  it.each(['development', 'production'] as const)(
    'keeps pure path weight stable with unrelated states in %s',
    (namingMode) => {
      const session = createGssCompilerSession({ projectRoot: '/app', namingMode });
      const id = '/app/Card.gss';
      const source = '.card .title{color:red}';
      session.replaceStylesheet({ id: '/app/Flat.gss', source: '.flat{color:red}' });
      const title = (extra: string) =>
        session.replaceStylesheet({ id, source: source + extra }).module!.scopeSchema.exports.card!
          .targets.title!.selfClassName;
      const name = title('');
      expect(name).not.toBe(session.getScopeSchema('/app/Flat.gss')!.exports.flat!.selfClassName);
      expect(session.finalize().css).toContain(`.${name}.${name} {`);
      expect(title('.x:hover{opacity:.5}')).toBe(name);
      expect(title('')).toBe(name);
    }
  );

  it('keeps the maximum :is() weight on short branches and shares only equal weights', () => {
    const session = createGssCompilerSession({ projectRoot: '/app' });
    for (const [id, source] of [
      ['A', ':is(.a,.b.c){color:red}.a{color:blue}'],
      ['B', '.x,.y.z{ & { color:red } }.x{color:blue}'],
      ['C', '.flat{color:red}.other{color:blue}']
    ] as const) {
      expect(session.replaceStylesheet({ id: `/app/${id}.gss`, source }).diagnostics).toEqual([]);
    }
    const name = session.getScopeSchema('/app/A.gss')!.exports.a!.selfClassName;
    const rule = session.finalize().manifest.rules.find((r) => r.className === name);
    expect(rule).toMatchObject({
      selector: `.${name}.${name}`,
      value: 'red',
      sources: ['A.gss', 'B.gss']
    });
    expect(session.getScopeSchema('/app/C.gss')!.exports.flat!.selfClassName).not.toBe(name);
  });

  it('keeps parent list validity through nested conditions without guarding authored :is() alternatives', () => {
    const session = createGssCompilerSession({ projectRoot: '/app' });
    const id = '/app/A.gss';
    const source =
      '.a,.b:unsupported{@media all{&{&{opacity:.2}}}}' + ':is(.a,.b:unsupported){opacity:.8}';
    expect(session.replaceStylesheet({ id, source }).diagnostics).toEqual([]);
    const { css } = session.finalize();
    const selectors = new Map<string, string>();
    postcss.parse(css).walkDecls('opacity', (decl) => {
      selectors.set(decl.value, (decl.parent as postcss.Rule).selector);
    });
    expect(selectors.get('.2')).toContain(', :not(*) .g:unsupported');
    expect(selectors.get('.8')).not.toContain(':not(*)');
    expect(Object.keys(session.getScopeSchema(id)!.exports).sort()).toEqual(['a', 'b']);
    const global = '.a,.b:GLOBAL(.outside){&{opacity:.5}}';
    expect(session.replaceStylesheet({ id, source: global }).diagnostics).toEqual([]);
    expect(session.finalize().css).not.toMatch(/:global\(/i);
  });

  it('leaves malformed alternatives in a forgiving :is() list for the browser', () => {
    const session = createGssCompilerSession({ projectRoot: '/app' });
    const source = ':is(>,.a.b) :not(.d){color:red}';
    expect(session.replaceStylesheet({ id: '/app/A.gss', source }).diagnostics).toEqual([]);
    const names = session.getScopeSchema('/app/A.gss')!.exports;
    expect(session.finalize().css).toContain(
      `:is(>,.${names.a!.selfClassName}.${names.b!.selfClassName}) :not(.${names.d!.selfClassName})`
    );
  });

  it('does not treat an unqualified universal as a stricter local condition', () => {
    const session = createGssCompilerSession({ projectRoot: '/app' });
    for (const source of ['*.a{color:red}.a{color:blue}', '.a{color:red}*.a{color:blue}']) {
      session.replaceStylesheet({ id: '/app/A.gss', source });
      expect(session.finalize().manifest.rules.map((r) => r.value)).toEqual(['blue']);
    }
  });

  it.each(['development', 'production'] as const)(
    'shares only equal class weights in %s',
    (namingMode) => {
      const card = {
        id: '/app/Card.gss',
        source: '.card .title{color:red}.card .title:hover{color:orange}'
      };
      const panel = {
        id: '/app/Panel.gss',
        source: '.panel .label{color:red}.panel .label:hover{color:orange}'
      };
      const button = {
        id: '/app/Button.gss',
        source: '.button{color:red}button.button{color:blue}'
      };
      function compile(modules: (typeof card)[]) {
        const session = createGssCompilerSession({ projectRoot: '/app', namingMode });
        for (const mod of modules) {
          expect(session.replaceStylesheet(mod).committed).toBe(true);
        }
        return session;
      }
      const session = compile([card, panel, button]);
      const forward = session.finalize();
      const reverse = compile([button, panel, card]).finalize();
      const reds = forward.manifest.rules.filter((rule) => rule.value === 'red');
      expect(reds).toHaveLength(2);
      const flat = reds.find((rule) => rule.sources.includes('Button.gss'))!;
      const deep = reds.find((rule) => rule.sources.includes('Card.gss'))!;
      expect(flat.className).not.toBe(deep.className);
      expect(flat.sources).toEqual(['Button.gss']);
      expect(flat.selector).toBe(`.${flat.className}`);
      expect(deep.selector).toBe(`.${deep.className}.${deep.className}`);
      expect(deep.sources).toEqual(['Card.gss', 'Panel.gss']);
      expect(reverse.css).toBe(forward.css);
      expect(reverse.manifest).toEqual(forward.manifest);

      session.invalidate(card.id);
      expect(session.finalize().css).toBe(forward.css);
      session.invalidate(panel.id);
      expect(session.finalize().css).toBe(compile([button]).finalize().css);
    }
  );

  it('produces identical deterministic CSS regardless of module registration order', () => {
    const modules = createDesignSystemModules();

    const forward = createGssCompilerSession({ projectRoot: '/app', namingMode: 'production' });
    for (const mod of modules) {
      forward.replaceStylesheet({ id: mod.id, source: mod.source });
    }

    const reversed = createGssCompilerSession({ projectRoot: '/app', namingMode: 'production' });
    for (const mod of [...modules].reverse()) {
      reversed.replaceStylesheet({ id: mod.id, source: mod.source });
    }

    expect(reversed.finalize().css).toBe(forward.finalize().css);
  });

  it('handles modern CSS combinations (@starting-style, @supports, all: unset, logical+physical, :where/:is/:has) without blocking', () => {
    const session = createGssCompilerSession({ projectRoot: '/app', namingMode: 'production' });
    const result = session.replaceStylesheet({
      id: '/app/src/ModernDialog.gss',
      source: `
        .dialog {
          opacity: 1;
          transform: translateY(0);
          padding-inline: 16px;
          padding-left: 24px;
          transition: opacity 200ms ease, transform 200ms ease;

          @starting-style {
            opacity: 0;
            transform: translateY(8px);
          }

          @supports (backdrop-filter: blur(8px)) {
            backdrop-filter: blur(8px);
          }
        }

        .resetBtn {
          color: red;
          all: unset;
          cursor: pointer;
          display: inline-flex;
        }

        .field:where(:not([disabled])):is(:hover, :focus-visible) {
          outline: 2px solid currentColor;
        }

        .field::before {
          content: '';
        }

        .field input::placeholder {
          color: #94a3b8;
        }
      `
    });

    expect(result.committed).toBe(true);
    expect(result.diagnostics).toEqual([]);

    const css = session.finalize().css;
    expect(css).toContain('@starting-style');
    expect(css).toContain('@supports (backdrop-filter: blur(8px))');
    expect(css).toContain('all: unset;');
    expect(css).toContain('::before');
    expect(css).toContain('::placeholder');

    // Verify `all: unset;` appears AFTER `color: red;` in emitted order so reset semantics hold.
    expect(css.indexOf('color: red;')).toBeLessThan(css.indexOf('all: unset;'));
  });

  it('preserves LKG state on syntax error and converges cleanly after incremental recovery', () => {
    const modules = createDesignSystemModules();
    const session = createGssCompilerSession({ projectRoot: '/app', namingMode: 'production' });
    for (const mod of modules) {
      session.replaceStylesheet({ id: mod.id, source: mod.source });
    }
    const baselineCss = session.finalize().css;

    // Inject syntax error into one module: must reject and preserve LKG CSS verbatim.
    const broken = session.replaceStylesheet({
      id: '/app/src/components/Button.gss',
      source: '.root { color: ;;; broken'
    });
    expect(broken.committed).toBe(false);
    expect(broken.diagnostics.some((d) => d.code === 'GSS1001')).toBe(true);
    expect(session.finalize().css).toBe(baselineCss);

    // Recover with an updated valid stylesheet and compare against a fresh session.
    const updatedButton = modules
      .find((m) => m.id === '/app/src/components/Button.gss')!
      .source.replace('border-radius: 8px;', 'border-radius: 12px;');
    const recovered = session.replaceStylesheet({
      id: '/app/src/components/Button.gss',
      source: updatedButton
    });
    expect(recovered.committed).toBe(true);

    const fresh = createGssCompilerSession({ projectRoot: '/app', namingMode: 'production' });
    for (const mod of modules) {
      fresh.replaceStylesheet({
        id: mod.id,
        source: mod.id === '/app/src/components/Button.gss' ? updatedButton : mod.source
      });
    }
    expect(session.finalize().css).toBe(fresh.finalize().css);
  });
});
