import { describe, expect, it } from 'vitest';
import {
  createIdentityViewSession as createGssCompilerSession,
  matchingSelector
} from './identity-view-session.js';

const moduleId = '/project/src/card.gss';
const specificityList = '.card:has(.error, .warning:hover) { color: red; }';
const competingRule = '.card[data-active="yes"] { color: blue; }';

describe('observed selector-list specificity', () => {
  it('keeps the complete conjunction when selector branches share declarations and observed markers', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const left = '.card:has(.a,.b):has(.c)';
    const right = '.card:has(.a):has(.b,.c)';
    const replacement = compiler.replaceStylesheet({
      id: moduleId,
      source: `${left},${right},${left} { color: red }`
    });
    expect(replacement).toMatchObject({
      committed: true,
      diagnostics: [],
      module: { compilationMode: 'atomic' }
    });
    const scopes = replacement.module!.scopeSchema.exports;
    const marker = (name: string) => '.' + scopes[name]!.selfClassName;
    expect(compiler.finalize().manifest.rules.map(matchingSelector).sort()).toEqual(
      [
        `${marker('card')}:has(${marker('a')},${marker('b')}):has(${marker('c')})`,
        `${marker('card')}:has(${marker('a')}):has(${marker('b')},${marker('c')})`
      ].sort()
    );
  });

  it.each(['.a,.b:checked', '.b:checked,.a'])(
    'compares the full observation %s with a structural competitor without GSS1205 blocking',
    (list) => {
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const observed = `.root .card:has(${list}) { opacity:.5 }`;
      const replace = (attrs: string) =>
        compiler.replaceStylesheet({
          id: moduleId,
          source: observed + `.root${attrs} + .card { opacity:.75 }`
        });
      expect(replace('[ready]')).toMatchObject({ committed: true, diagnostics: [] });
      expect(replace('[ready][open]')).toMatchObject({ committed: true, diagnostics: [] });
    }
  );

  it('compiles equal-specificity observed and structural competitors cleanly via order slots', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const observed = '.root .card:has(button,.a):has(.a) { color: red }';
    const replace = (states: string) =>
      compiler.replaceStylesheet({
        id: moduleId,
        source: observed + `.root${states} + .card { color: blue }`
      });
    expect(replace(':hover').committed).toBe(true);
    expect(replace(':hover:focus').committed).toBe(true);
  });

  it.each([false, true])(
    'retains native complex-list specificity for every branch against a class-only competitor (reverse=%s)',
    (reverse) => {
      const observed = '.card:has(div .local, .owned) { color: red; }';
      const competitor = '.card[data-active="yes"] { color: blue; }';
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: moduleId,
        source: (reverse ? [competitor, observed] : [observed, competitor]).join('\n')
      });
      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      const scopes = replacement.module!.scopeSchema.exports;
      const local = scopes.local!.selfClassName;
      const owned = scopes.owned!.selfClassName;
      const redRules = compiler.finalize().manifest.rules.filter((rule) => rule.value === 'red');
      expect(redRules).toHaveLength(2);
      expect(new Set(redRules.map((rule) => rule.className)).size).toBe(2);
      // Native :has(div .local,.owned) has (0,1,1); :where keeps the branch witness at zero.
      for (const rule of redRules) {
        expect(rule.selector).toContain(
          `.${rule.className}:has(div .${local},.${owned}):where(:has(`
        );
      }
      expect(redRules.map((rule) => rule.selector).join('\n')).toContain(
        `:where(:has(div .${local}))`
      );
      expect(redRules.map((rule) => rule.selector).join('\n')).toContain(`:where(:has(.${owned}))`);
      expect(
        compiler.finalize().manifest.rules.filter((rule) => rule.value === 'blue')
      ).toHaveLength(1);
    }
  );

  it.each([false, true])(
    'does not compare guessed scalar specificity against an opaque complex observation (reverse=%s)',
    (reverse) => {
      const observed = '.trigger .card:has(div .local, .owned) { color: red; }';
      const structural = '.trigger:checked + .card { color: blue; }';
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({
        id: moduleId,
        source: (reverse ? [structural, observed] : [observed, structural]).join('\n')
      });
      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      const rules = compiler.finalize().manifest.rules;
      expect(rules.filter((rule) => rule.value === 'red')).toHaveLength(2);
      expect(rules.filter((rule) => rule.value === 'blue')).toHaveLength(1);
      for (const rule of rules.filter((rule) => rule.value === 'red')) {
        expect(rule.selector.startsWith(`.${rule.className}.${rule.className}:has(`)).toBe(true);
        expect(rule.selector).toContain(':where(:has(');
      }
    }
  );

  it('keeps shared observation provenance across different native complex lists and LKG', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const source =
      '.card:has(div .local, .owned) { color: red; } .card:has(span .other, .owned) { color: red; }';
    const replacement = compiler.replaceStylesheet({ id: moduleId, source });
    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    const before = compiler.finalize();
    const shared = before.manifest.rules.filter((rule) =>
      rule.selector.endsWith(
        `:where(:has(.${replacement.module!.scopeSchema.exports.owned!.selfClassName}))`
      )
    );
    expect(shared).toHaveLength(2);
    expect(shared[0]!.selector).not.toBe(shared[1]!.selector);
    expect(shared.every((rule) => rule.origins.length === 1)).toBe(true);
    expect(
      compiler.replaceStylesheet({ id: moduleId, source: '.card: { color: blue; }' }).committed
    ).toBe(false);
    expect(compiler.finalize()).toEqual(before);
  });

  it.each([false, true])(
    'retains list-maximum specificity on every observed branch (reverse=%s)',
    (reverse) => {
      const source = (
        reverse ? [competingRule, specificityList] : [specificityList, competingRule]
      ).join('\n');
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({ id: moduleId, source });
      const css = compiler.finalize().css;
      const subject = replacement.module?.scopeSchema.exports.card?.selfClassName
        .split(' ')
        .find((name) => name.includes('--observed_error'));
      const observed = replacement.module?.scopeSchema.exports.error?.selfClassName;

      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      expect(subject).toBe(
        'gss-hs--module_src_2f_card_2e_gss--subject_card--relation_descendant--observed_error'
      );
      expect(observed).toBeDefined();
      const warningSubject = replacement.module?.scopeSchema.exports.card?.selfClassName
        .split(' ')
        .find((name) => name.includes('--state_hover--observed_warning'));
      const warningObserved = replacement.module?.scopeSchema.exports.warning?.selfClassName
        .split(' ')
        .find((name) => name.includes('--observed_warning'));
      expect(warningSubject).toBeDefined();
      expect(warningObserved).toBeDefined();
      expect(css).toContain(
        `.${subject}:has(.${observed},.${warningObserved}:hover):where(:has(.${observed})) {\n  color: red;\n}`
      );
      expect(css).toContain(
        `.${warningSubject}:has(.${observed},.${warningObserved}:hover):where(:has(.${warningObserved}:hover)) {\n  color: red;\n}`
      );
      const blueRule = css.split('\n\n').find((rule) => rule.includes('color: blue;'));
      expect(blueRule).toContain('[data-active="yes"]');
      expect(blueRule).not.toContain(subject);
    }
  );

  it.each([false, true])(
    'retains the strongest shared branch when list order changes (strongerFirst=%s)',
    (strongerFirst) => {
      const weaker = '.card:has(.error, .warning) { color: red; }';
      const stronger = '.card:has(.error, .warning:hover) { color: red; }';
      const rules = strongerFirst ? [stronger, weaker] : [weaker, stronger];
      const source = [...rules, weaker, '.card:hover { color: blue; }'].join('\n');
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const replacement = compiler.replaceStylesheet({ id: moduleId, source });
      const css = compiler.finalize().css;
      const redRules = css.split('\n\n').filter((rule) => rule.includes('color: red;'));
      const subject = replacement.module?.scopeSchema.exports.card?.selfClassName
        .split(' ')
        .find((name) => name.includes('--observed_error'));
      const observed = replacement.module?.scopeSchema.exports.error?.selfClassName;

      expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
      expect(subject).toBeDefined();
      expect(observed).toBeDefined();
      const errorRules = redRules.filter((rule) => rule.includes(`:where(:has(.${observed}))`));
      expect(errorRules).toHaveLength(3);
      expect(errorRules.every((rule) => rule.startsWith(`.${subject}:has(`))).toBe(true);
      expect(errorRules.filter((rule) => rule.includes(':hover)'))).toHaveLength(1);
      expect(redRules).toHaveLength(6);
      expect(css).toContain('color: blue;');
    }
  );

  it('keeps deduplicated specificity emissions through replacement and failed LKG updates', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const weaker = '.card:has(.error, .warning) { color: red; }';
    const stronger = '.card:has(.error, .warning:hover) { color: red; }';
    const accepted = compiler.replaceStylesheet({
      id: moduleId,
      source: [stronger, weaker, '.card:hover { color: blue; }'].join('\n')
    });
    const beforeFailure = compiler.finalize().css;
    const rejected = compiler.replaceStylesheet({
      id: moduleId,
      source: '.card: { color: green; }'
    });

    expect(accepted).toMatchObject({ committed: true, diagnostics: [] });
    expect(beforeFailure.match(/color: red;/g)).toHaveLength(4);
    expect(rejected.committed).toBe(false);
    expect(compiler.finalize().css).toBe(beforeFailure);
  });

  it.each([false, true])(
    'retains native type specificity for a type-only :has() list in either authored order (reverse=%s)',
    (reverse) => {
      const observed = '.card:has(button, span) { background-color: red; }';
      const base = '.card { background-color: blue; }';
      const compiler = createGssCompilerSession({ projectRoot: '/project' });
      const result = compiler.replaceStylesheet({
        id: moduleId,
        source: (reverse ? [base, observed] : [observed, base]).join('\n')
      });
      expect(result).toMatchObject({ committed: true, diagnostics: [] });
      const css = compiler.finalize().css;
      expect(css).toContain(':has(button)');
      expect(css).toContain(':has(span)');
      expect(css).not.toContain(':has(:where(button))');
      expect(css).not.toContain(':has(:where(span))');
      expect(css).toContain('background-color: blue;');
    }
  );

  it('keeps the mixed list maximum without adding witness specificity', () => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const replacement = compiler.replaceStylesheet({
      id: moduleId,
      source: '.card:has(button, .error) { color: red; }'
    });
    const css = compiler.finalize().css;
    const subject = replacement.module?.scopeSchema.exports.card?.selfClassName
      .split(' ')
      .find((name) => name.includes('--residual_'));
    const errorSubject = replacement.module?.scopeSchema.exports.card?.selfClassName
      .split(' ')
      .find((name) => name.includes('--observed_error'));
    const observed = replacement.module?.scopeSchema.exports.error?.selfClassName;

    expect(replacement).toMatchObject({ committed: true, diagnostics: [] });
    expect(subject).toBeDefined();
    expect(errorSubject).toBeDefined();
    expect(observed).toBeDefined();
    expect(css).toContain(
      `.${subject}:has(button,.${observed}):where(:has(button)) {\n  color: red;\n}`
    );
    expect(css).toContain(
      `.${errorSubject}:has(button,.${observed}):where(:has(.${observed})) {\n  color: red;\n}`
    );
  });
});

it.each(['.card:has(> .flag)::before', '.card:has(.flag) .title::after'])(
  'never emits an unconditional pseudo-element alongside %s',
  (selector) => {
    const compiler = createGssCompilerSession({ projectRoot: '/project' });
    const result = compiler.replaceStylesheet({
      id: moduleId,
      source: `${selector} { color: red }`
    });
    expect(result.diagnostics).toEqual([]);
    const rules = compiler.finalize().manifest.rules;
    expect(rules).toHaveLength(1);
    const flag = result.module!.scopeSchema.exports.flag!.selfClassName;
    expect(rules[0]!.selector).toContain(`.${flag})`);
    expect(rules[0]!.selector).toMatch(/:has\(.+\).*::(before|after)$/);
  }
);
