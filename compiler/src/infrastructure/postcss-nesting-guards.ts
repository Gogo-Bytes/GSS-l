import type postcss from 'postcss';
import type selectorParser from 'postcss-selector-parser';
import { asciiLowercase, cssToken, cssTokens, trimCssWhitespace } from '../domain/css-syntax.js';
import type { ParsedCondition } from '../domain/parsed-stylesheet.js';
import { inStyleRule } from './postcss-at-rules.js';
import { nativeListGuard } from './postcss-selector-parser.js';

// A strict flattened selector already checks its ancestors.
function mayForgiveBranch(selector: string) {
  return cssTokens(selector).some(({ raw }) => {
    if (raw[0] !== cssToken.Function) {
      return false;
    }
    const name = asciiLowercase(raw[4].value);
    return name === 'is' || name === 'where';
  });
}

// Nesting can turn a strict parent list into a forgiving :is(). PostCSS clones
// rules during expansion but retains their original source objects.
export class NestedSelectorGuards {
  private readonly guards = new WeakMap<postcss.Source, string>();

  record(rule: postcss.Rule, root: selectorParser.Root) {
    if (!rule.nodes.some((child) => child.type === 'rule' || child.type === 'atrule')) {
      return;
    }
    const inherited = this.guards.get(rule.source!) ?? '';
    const current = nativeListGuard(root, inStyleRule(rule) ? 'relative' : 'parent') ?? '';
    const guard = inherited === ',' || current === ',' ? ',' : inherited + current;
    if (guard) {
      this.inherit(rule, guard);
    }
  }

  private inherit(parent: postcss.Rule | postcss.AtRule, guard: string) {
    for (const child of parent.nodes ?? []) {
      if (child.type === 'atrule') {
        this.inherit(child, guard);
      } else if (child.type === 'rule' || (parent.type === 'atrule' && child.type === 'decl')) {
        this.guards.set(child.source!, guard);
      }
    }
  }

  forRule(rule: postcss.Rule, conditions: readonly ParsedCondition[]): string | undefined {
    const guard = this.guards.get(rule.source!);
    if (!guard || guard === ',' || mayForgiveBranch(rule.selector)) {
      return guard;
    }
    // An implicit scope root omits the enclosing selector altogether.
    return conditions.some(
      ({ kind, query }) =>
        kind === 'scope' && (!trimCssWhitespace(query).startsWith('(') || mayForgiveBranch(query))
    )
      ? guard
      : undefined;
  }
}
