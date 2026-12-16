import type { ParsedCondition, ParsedStyleRule } from '../domain/parsed-stylesheet.js';

export function groupRulesByCondition(
  rules: readonly ParsedStyleRule[]
): ReadonlyMap<string, readonly ParsedStyleRule[]> {
  const groups = new Map<string, ParsedStyleRule[]>();
  for (const rule of rules) {
    const key = `${rule.layer ?? ''}\x1f${ruleCondition(rule)}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(rule);
    groups.set(key, bucket);
  }
  return groups;
}

export function ruleCondition(
  rule: Pick<ParsedStyleRule, 'conditions' | 'selectorListGuard'>
): string {
  const chain = canonicalCondition(rule.conditions);
  return rule.selectorListGuard ? `${chain}\x1e${rule.selectorListGuard}` : chain;
}

export function selectorListBranch(
  rule: Pick<ParsedStyleRule, 'selectorListGuard'>,
  selector: string
): string {
  return selector + (rule.selectorListGuard ?? '');
}

export function canonicalCondition(conditions: readonly ParsedCondition[]): string {
  if (conditions.length === 0) {
    return 'base';
  }
  return conditions
    .map(({ kind, query, scopeModule }) =>
      scopeModule === undefined
        ? `${kind}:${query}`
        : `${kind}:local:${JSON.stringify([scopeModule, query])}`
    )
    .join('&&');
}
