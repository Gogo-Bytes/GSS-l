import { describe, expect, it } from 'vitest';
import { createGssCompilerSession } from '../src/index.js';

const id = '/project/editor.gss';
const source = '.editor :global(.ProseMirror-focused) { color: red; }';

describe('anchored external declaration target', () => {
  it('exports only the owned anchor and emits a native descendant selector without adding a class to the external node', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['editor']);
    expect(schema.exports.editor!.targets).toEqual({});
    const anchor = schema.exports.editor!.selfClassName;
    expect(anchor).not.toBe('');
    const css = session.finalize().css;
    expect(css).toContain(`.${anchor} .ProseMirror-focused {\n  color: red;\n}`);
    expect(css).not.toContain(':global(');
    expect(schema.exports).not.toHaveProperty('ProseMirror-focused');
  });

  it.each([
    ['.editor :global(button) { color: red; }', 'button'],
    ['.editor :global([data-mode]) { color: red; }', '[data-mode]'],
    ['.editor :global([data-mode="ready"]) { color: red; }', '[data-mode="ready"]']
  ])('anchors one external tag/attribute target without exporting it: %s', (input, target) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source: input });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['editor']);
    expect(schema.exports.editor!.targets).toEqual({});
    const anchor = schema.exports.editor!.selfClassName;
    expect(session.finalize().css).toContain(`.${anchor} ${target} {\n  color: red;\n}`);
    expect(session.finalize().css).not.toContain(':global(');
  });

  it('keeps CSS-escaped equality values native on an external attribute target', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const input = String.raw`.editor :global([data-mode="a\a b"]) { color: red; }`;
    const result = session.replaceStylesheet({ id, source: input });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const anchor = result.module!.scopeSchema.exports.editor!.selfClassName;
    expect(session.finalize().css).toContain(
      `.${anchor} ${String.raw`[data-mode="a\a b"]`} {\n  color: red;\n}`
    );
    expect(result.module!.scopeSchema.exports.editor!.targets).toEqual({});
  });

  it('retains every owned ancestor and the native target specificity for an external tag', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source: '.outer .editor :global(button) { color: red; }' });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const outer = session.getScopeSchema(id)!.exports.outer!;
    const editor = outer.targets.editor!;
    expect(session.finalize().css).toContain(
      `.${outer.selfClassName} .${editor.selfClassName} button {\n  color: red;\n}`
    );
    expect(editor.targets).toEqual({});
  });

  it('keeps unproved tag/attribute external-target compositions fail-closed with rollback', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    const before = session.finalize();
    const schema = session.getScopeSchema(id);
    for (const unsupported of [
      ':global(button) { color: blue; }',
      '.editor:global(button) { color: blue; }',
      '.editor :global(button[data-mode="ready"]) { color: blue; }',
      '.editor :global([ns|data-mode^="ready"]) { color: blue; }',
      '.editor :global([data-mode="ready" q]) { color: blue; }',
      '.editor :global(button):hover { color: blue; }',
      '.editor :global(button) .child { color: blue; }'
    ]) {
      expect(session.replaceStylesheet({ id, source: unsupported })).toMatchObject({
        committed: false, generation: 1,
        diagnostics: [{ code: 'GSS1101', reason: 'capability-not-registered' }]
      });
      expect(session.finalize()).toEqual(before);
      expect(session.getScopeSchema(id)).toEqual(schema);
    }
  });

  it('retains both competing external tag and attribute writes', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    expect(session.replaceStylesheet({ id, source: [
      '.editor :global(button) { color: red; }',
      '.editor :global([data-mode="ready"]) { color: blue; }'
    ].join(' ') })).toMatchObject({ committed: true, generation: 2, diagnostics: [] });
    expect(session.finalize().manifest.rules.map(r => r.value)).toEqual(['red', 'blue']);
  });

  it('keeps an externally supplied compound class as one native target without exporting either class', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.editor :global(.ProseMirror.ProseMirror-focused) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['editor']);
    expect(schema.exports.editor!.targets).toEqual({});
    const anchor = schema.exports.editor!.selfClassName;
    expect(session.finalize().css).toContain(
      `.${anchor} .ProseMirror.ProseMirror-focused {\n  color: red;\n}`
    );
    expect(JSON.stringify(schema)).not.toContain('ProseMirror-focused');
  });

  it('uses an external class on the owned node as a condition, not as an external declaration target', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.editor:global(.ProseMirror-focused) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['editor']);
    expect(schema.exports.editor!.targets).toEqual({});
    const ownedClass = schema.exports.editor!.selfClassName;
    expect(session.finalize().css).toContain(
      `.${ownedClass}.ProseMirror-focused {\n  color: red;\n}`
    );
    expect(JSON.stringify(schema)).not.toContain('ProseMirror-focused');
  });

  it.each(['border-inline-start', 'border-inline-end', 'border-block-start', 'border-block-end'])(
    'preserves the authored %s shorthand under a same-node external class', property => {
      const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
      const source = `.box:global(.active){${property}:var(--edge)!important}`;
      const update = session.replaceStylesheet({ id, source });
      expect(update).toMatchObject({ committed: true, diagnostics: [], module: { compilationMode: 'atomic' } });
      const { box } = update.module!.scopeSchema.exports;
      expect(session.finalize().manifest.rules).toMatchObject([{
        selector: `.${box!.selfClassName}.active`, property, value: 'var(--edge)', important: true,
        origins: [{ range: { start: source.indexOf(property), end: source.indexOf('}') } }]
      }]);
    });

  describe.each([{}, { compatibilityTargetStages: [{ chrome: '120' }] }])('escaped opacity with %j', options => {
    const escaped = String.raw`opac\69ty`;
    const config = { projectRoot: '/project', ...options };

    it('emits the same-node condition and keeps the authored origin', () => {
      const session = createGssCompilerSession(config);
      for (const [prefix, property] of [['', 'opacity'], ['', escaped], [';; ', String.raw`OPAC\49TY`], ['', String.raw`opac\69 ty`]] as const) {
        const source = `.card:global(.active){${prefix}${property}:.4}`;
        const result = session.replaceStylesheet({ id, source });
        expect(result).toMatchObject({ committed: true, diagnostics: [], module: { compilationMode: 'atomic' } });
        const scopes = result.module!.scopeSchema.exports;
        expect(Object.keys(scopes)).toEqual(['card']);
        expect(scopes.card!.targets).toEqual({});
        const { css, manifest } = session.finalize();
        const selector = `.${scopes.card!.selfClassName}.active`;
        expect(manifest.rules).toMatchObject([{ selector, property, value: '.4', origins: [
          { range: { start: source.indexOf(property), end: source.indexOf('}') } }
        ] }]);
        expect(css).toContain(`${selector} {\n  ${options.compatibilityTargetStages ? 'opacity' : property}: .4;\n}`);
      }
    });

    it('does not migrate a local module or grant the escape to other properties or selectors', () => {
      const session = createGssCompilerSession(config);
      const note = '.note{width:40px;inline-size:80px}';
      expect(session.replaceStylesheet({ id, source: '.unused{opacity:.4}' + note }).module?.compilationMode).toBe('atomic');
      expect(session.replaceStylesheet({ id, source: `.unused{${escaped}:.4}` + note })).toMatchObject({
        module: { compilationMode: 'preserved', fallbackReasons: [{ property: escaped,
          reason: options.compatibilityTargetStages ? 'compatibility-sequence-unatomizable' : 'property-effect-not-registered' }] },
        diagnostics: [{ code: 'GSS1104' }]
      });
      const lastGood = session.finalize();
      for (const source of [`.outer .card:global(.active){${escaped}:.4}`, `.card :global(.active){${escaped}:.4}`,
        `.card:focus:global(.active){${escaped}:.4}`, `.card:global(.active),.local{${escaped}:.4}`,
        ...[String.raw`col\6fr`, 'future-paint', `_${escaped}`, `*${escaped}`, `${escaped} ?`, String.raw`opac\69ty\ `].map(
          property => `.card:global(.active){${property}:.4}`)]) {
        expect(session.replaceStylesheet({ id, source }), source).toMatchObject({ committed: false, diagnostics: [{ code: 'GSS1101' }] });
        expect(session.finalize()).toEqual(lastGood);
      }
    });
  });

  it('admits order on a flat same-node external class without granting it to other selectors', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', atomizationFallback: 'error' });
    const source = '.row:global(.active){order:-1}';
    const result = session.replaceStylesheet({ id, source });
    expect(result).toMatchObject({ committed: true, diagnostics: [], module: { compilationMode: 'atomic' } });
    const scopes = result.module!.scopeSchema.exports;
    expect(Object.keys(scopes)).toEqual(['row']);
    expect(scopes.row!.targets).toEqual({});
    const lastGood = session.finalize();
    expect(lastGood.manifest.rules).toMatchObject([{ selector: `.${scopes.row!.selfClassName}.active`,
      property: 'order', value: '-1', origins: [{ range: { start: source.indexOf('order'), end: source.indexOf('}') } }] }]);
    for (const rejected of ['.row{order:-1}', '.row :global(.active){order:-1}', '.parent .row:global(.active){order:-1}',
      '.row:focus:global(.active){order:-1}', '.row{order:0}' + source, source + '.row:global(.active){future-paint:1}']) {
      expect(session.replaceStylesheet({ id, source: rejected })).toMatchObject({ committed: false, diagnostics: [{ code: 'GSS1101' }] });
      expect(session.finalize()).toEqual(lastGood);
    }
  });

  it('does not register these writes for other selectors or bypass existing conflict checks', () => {
    const session = createGssCompilerSession({ projectRoot: '/project', atomizationFallback: 'error' });
    const edge = 'border-inline-start:var(--edge)';
    expect(session.replaceStylesheet({ id, source: `.box:global(.active){${edge}}` }).committed).toBe(true);
    const lastGood = session.finalize();
    for (const [source, code] of [
      [`.box{${edge}}`, 'GSS1101'], [`.box :global(.active){${edge}}`, 'GSS1101'],
      [`.box{${edge}}.other:global(.active){color:blue}`, 'GSS1101'],
      [`.box:focus:global(.active){${edge}}`, 'GSS1101'], ['.box:global(.active){future-paint:1}', 'GSS1101'],
      ['.box:global(.active){margin-inline:1px;margin-left:9px}', 'GSS1206']
    ] as const) {
      expect(session.replaceStylesheet({ id, source })).toMatchObject({ committed: false, diagnostics: [{ code }] });
      expect(session.finalize()).toEqual(lastGood);
    }
  });

  it('preserves owned ancestors and same-node class specificity without adding a class to external nodes', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.outer .editor:global(.ProseMirror-focused) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const outer = session.getScopeSchema(id)!.exports.outer!;
    const editor = outer.targets.editor!;
    expect(session.finalize().css).toContain(
      `.${outer.selfClassName} .${editor.selfClassName}.ProseMirror-focused {\n  color: red;\n}`
    );
  });

  it.each([
    '.editor { color: blue; } .editor:global(.ProseMirror-focused) { color: red; }',
    '.editor:global(.ProseMirror-focused) { color: red; } .editor { color: blue; }'
  ])('lets a proven same-node external class refine one normal base property in either source order: %s', (source) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['editor']);
    const classes = schema.exports.editor!.selfClassName.split(' ');
    expect(classes).toHaveLength(2);
    const css = session.finalize().css;
    expect(css).toContain('color: blue;');
    expect(css).toContain('color: red;');
    expect(css).toContain('.ProseMirror-focused {');
  });

  it.each([
    '.editor { margin: 1px; } .editor:global(.ProseMirror-focused) { margin-left: 2px; }',
    '.editor { color: blue !important; } .editor:global(.ProseMirror-focused) { color: red; }',
    '.editor{margin:1px;margin-left:7px;margin:bad}.editor:global(.active){margin:3px;margin-left:9px;margin:bad}'
  ])('admits competing base and same-node declarations: %s', mixed => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source: mixed })).toMatchObject({ committed: true, diagnostics: [] });
    expect(Object.keys(session.getScopeSchema(id)!.exports)).toEqual(['editor']);
    const snapshot = session.finalize();
    expect(session.replaceStylesheet({ id, source: mixed + '.editor{all:unset}' }).committed).toBe(false);
    expect(session.finalize()).toEqual(snapshot);
  });

  it.each([':focus', '[data-mode="ready"]', ':is(:focus)'])('keeps a native tie between %s and a same-node external class', condition => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const base = '.editor{margin-left:5px}', local = `.editor${condition}{margin-left:4px}`;
    const external = '.editor:global(.active){margin:1px;margin-left:9px;margin:gss-unsupported}';
    for (const reverse of [false, true]) {
      expect(session.replaceStylesheet({ id, source: base + (reverse ? external + local : local + external) })).toMatchObject({ committed: true, diagnostics: [] });
      expect(session.finalize().manifest.rules.filter(r => r.property === 'margin-left').map(r => r.value))
        .toEqual(reverse ? ['5px', '9px', '4px'] : ['5px', '4px', '9px']);
    }
    const snapshot = session.finalize();
    expect(session.replaceStylesheet({ id, source: base + local + external + '.editor{all:unset}' }).committed).toBe(false);
    expect(session.finalize()).toEqual(snapshot);
  });

  it('rejects unproved mixed same-node external conditions transactionally', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    const previous = session.finalize();
    for (const unsupported of [
      '.outer .editor { color: blue; } .outer .editor:global(.ProseMirror-focused) { color: red; }',
      '.editor:global(.ProseMirror-focused) { unregistered-shorthand: value; }',
      '.editor:global(.ProseMirror-focused) .child { color: red; }',
      '.editor:global(.ProseMirror-focused):hover { color: red; }'
    ]) {
      const result = session.replaceStylesheet({ id, source: unsupported });
      expect(result).toMatchObject({ committed: false, generation: 1,
        diagnostics: [{ code: 'GSS1101', reason: 'capability-not-registered' }] });
      expect(session.finalize()).toEqual(previous);
    }
  });

  it('observes an explicit external class inside :has without exporting or classing that node', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.editor:has(:global(.ProseMirror-focused)) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['editor']);
    expect(schema.exports.editor!.targets).toEqual({});
    const css = session.finalize().css;
    expect(css).toContain(':has(.ProseMirror-focused)');
    expect(css).not.toContain(':global(');
    expect(JSON.stringify(schema)).not.toContain('ProseMirror-focused');
  });

  it.each([
    '.input:checked + .label { color: red; } .input .label:has(:global(.external)) { color: blue; }',
    '.input:checked:disabled + .label { color: red; } .input .label:has(:global(.external.active)) { color: blue; }'
  ])('rejects coactive structural and external observations at equal native specificity: %s', (unsafe) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source: '.label { color: green; }' }).committed).toBe(true);
    const previous = session.finalize();
    const result = session.replaceStylesheet({ id, source: unsafe });
    expect(result).toMatchObject({ committed: false, generation: 1,
      diagnostics: [{ code: 'GSS1205', reason: 'ambiguous-coactive-state-conflict' }] });
    expect(session.finalize()).toEqual(previous);
  });

  it('rewrites external and local classes in a :has selector list', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.editor:has(:global(.ProseMirror-focused), .owned) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const owned = session.getScopeSchema(id)!.exports.owned!.selfClassName;
    const css = session.finalize().css;
    expect(css).toContain('.ProseMirror-focused');
    expect(css).toContain(owned);
  });

  it.each([
    [':not(:global(.external))', ':not(.external)'],
    [':is(:global(.external))', ':is(.external)'],
    [':where(:global(.external))', ':where(.external)'],
    [':is(:global(.external), :global(.another))', ':is(.another,.external)']
  ])('keeps a single external class inside %s as a browser-matched owned-node condition', (authored, native) => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source: `.editor${authored} { color: red; }` });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['editor']);
    expect(schema.exports.editor!.targets).toEqual({});
    expect(session.finalize().css).toContain(`${native} {\n  color: red;\n}`);
    expect(session.finalize().css).not.toContain(':global(');
  });

  it('rejects preserved fallback when an explicit-global observed selector cannot be lowered', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    const previous = session.finalize();
    expect(session.replaceStylesheet({ id, source:
      '.editor:has(:global(.external)) { unregistered-property: value; }'
    })).toMatchObject({ committed: false, generation: 1,
      diagnostics: [{ code: 'GSS1101', reason: 'capability-not-registered' }] });
    expect(session.finalize()).toEqual(previous);
  });

  it('preserves an external compound inside a functional condition', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    const result = session.replaceStylesheet({ id, source:
      '.editor:not(:global(.external.active)) { color: blue; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    expect(session.finalize().css).toContain('.external.active');
  });

  it('keeps owned declarations and external targets separate in one Module', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.editor { display: block; } .editor :global(.ProseMirror-focused) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const anchor = session.getScopeSchema(id)!.exports.editor!.selfClassName;
    expect(anchor).toContain('g-display-block-');
    expect(session.finalize().css).toContain(' .ProseMirror-focused {\n  color: red;\n}');
  });

  it('does not conflate logical properties on an owned anchor with physical properties on its external descendant', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.editor { margin-inline: 1px; } .editor :global(.ProseMirror-focused) { margin-left: 2px; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
  });

  it('rejects logical/physical overlap on the same external target', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.editor :global(.ProseMirror-focused) { margin-inline: 1px; margin-left: 2px; }'
    });
    expect(result).toMatchObject({ committed: false,
      diagnostics: [{ code: 'GSS1206', reason: 'logical-physical-property-conflict' }] });
  });

  it('retains every owned ancestor and authored class specificity before the external target', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '.outer .editor :global(.ProseMirror-focused) { color: red; }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    const schema = session.getScopeSchema(id)!;
    expect(Object.keys(schema.exports)).toEqual(['outer']);
    const outer = schema.exports.outer!;
    const editor = outer.targets.editor!;
    expect(outer.selfClassName).not.toBe('');
    expect(editor.selfClassName).not.toBe('');
    expect(editor.targets).toEqual({});
    expect(session.finalize().css).toContain(
      `.${outer.selfClassName} .${editor.selfClassName} .ProseMirror-focused {\n  color: red;\n}`
    );
    expect(JSON.stringify(schema)).not.toContain('ProseMirror-focused');
  });

  it('retains registered media and authored layer around an external target', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project', layers: ['base'], conditions: { media: ['(min-width: 400px)'] }
    });
    const result = session.replaceStylesheet({ id, source:
      '@layer base { @media (min-width: 400px) { .editor :global(.ProseMirror-focused) { color: red; } } }'
    });
    expect(result).toMatchObject({ committed: true, diagnostics: [] });
    expect(session.getScopeSchema(id)!.exports.editor!.selfClassName).not.toBe('');
    const css = session.finalize().css;
    expect(css).toContain('@layer base;');
    expect(css).toContain('@layer base {\n  @media (min-width: 400px) {');
    expect(css).toContain(' .ProseMirror-focused {\n      color: red;');
    expect(css).not.toContain(':global(');
  });

  it('warns on an unregistered media query without inventing precedence', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source:
      '@media (min-width: 400px) { .editor :global(.ProseMirror-focused) { color: red; } }'
    });
    expect(result).toMatchObject({ committed: true,
      diagnostics: [{ code: 'GSS1102', severity: 'warning', reason: 'condition-not-registered' }] });
    expect(session.finalize().css).toContain('@media (min-width: 400px) {');
  });

  it.each(['', ' '])('keeps competing external writes in their registered layers (separator %j)', space => {
    const session = createGssCompilerSession({ projectRoot: '/project', layers: ['base', 'theme'] });
    const a = `@layer base{.editor${space}:global(.a){margin:1px;margin-left:9px;margin:gss-unsupported}}`;
    const b = `@layer theme{.editor${space}:global(.b){margin-left:3px}}`;
    expect(session.replaceStylesheet({ id, source: b + a })).toMatchObject({ committed: true, diagnostics: [] });
    const snapshot = session.finalize();
    expect(snapshot.css).toContain('@layer base, theme;');
    expect(snapshot.manifest.rules.map(r => r.value)).toEqual(['1px', '9px', 'gss-unsupported', '3px']);
    for (const source of [b.replace('theme', 'unknown') + a, a + b.replace('theme', 'unknown')]) {
      expect(session.replaceStylesheet({ id, source }).committed).toBe(false);
      expect(session.finalize()).toEqual(snapshot);
    }
  });

  it.each(['', ' '])('uses registered condition order for competing external writes (separator %j)', space => {
    const session = createGssCompilerSession({ projectRoot: '/project', conditions: {
      media: ['(min-width: 600px)', '(min-width: 400px)'], supports: ['(display: grid)']
    } });
    const target = `.editor${space}:global(.active)`;
    const a = `@media (min-width: 400px){${target}{margin:1px;margin-left:9px;margin:gss-unsupported}}`;
    const b = `@media (min-width: 600px){@supports (display: grid){${target}{margin-left:3px}}}`;
    for (const source of [a + b, b + a]) {
      expect(session.replaceStylesheet({ id, source })).toMatchObject({ committed: true, diagnostics: [] });
      expect(session.finalize().manifest.rules.map(r => r.value)).toEqual(['3px', '1px', '9px', 'gss-unsupported']);
    }
    const snapshot = session.finalize();
    expect(session.replaceStylesheet({ id, source: a + b.replace('display: grid', 'display: flex') }).committed).toBe(false);
    expect(session.finalize()).toEqual(snapshot);
  });

  it('keeps competing external effects across unregistered conditions fail-closed', () => {
    const session = createGssCompilerSession({
      projectRoot: '/project', conditions: { media: ['(min-width: 400px)'] }
    });
    const result = session.replaceStylesheet({ id, source: [
      '@media (min-width: 400px) { .editor :global(.ProseMirror-focused) { color: red; } }',
      '@media (min-width: 600px) { .editor :global(.ProseMirror-focused) { color: blue; } }'
    ].join(' ') });
    expect(result).toMatchObject({ committed: false, generation: 0,
      diagnostics: [{ code: 'GSS1205', reason: 'ambiguous-coactive-state-conflict' }] });
  });

  it('keeps the stronger native external selector when effects overlap', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id, source: source +
      ' .editor :global(.ProseMirror-focused.active) { color: blue; }'
    });
    expect(result).toMatchObject({ committed: true, generation: 1, diagnostics: [] });
    expect(session.finalize().css).toContain(' .ProseMirror-focused.active {');
  });

  it('rejects unanchored or unsupported external placements transactionally', () => {
    const session = createGssCompilerSession({ projectRoot: '/project' });
    expect(session.replaceStylesheet({ id, source }).committed).toBe(true);
    const previous = session.finalize();
    const schema = session.getScopeSchema(id);
    for (const unsupported of [
      ':global(.ProseMirror-focused) { color: blue; }',
      '.editor :global(.ProseMirror-focused):hover { color: blue; }',
      '.editor :global(.ProseMirror-focused) .child { color: blue; }',
      '.editor :global(.ProseMirror-focused) { unregistered-shorthand: blue; }'
    ]) {
      const result = session.replaceStylesheet({ id, source: unsupported });
      expect(result).toMatchObject({ committed: false, generation: 1,
        diagnostics: [{ code: 'GSS1101', reason: 'capability-not-registered' }] });
      expect(session.finalize()).toEqual(previous);
      expect(session.getScopeSchema(id)).toEqual(schema);
    }
  });
});
