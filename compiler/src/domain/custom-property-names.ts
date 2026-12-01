import { tokenize, tokenTypes } from 'css-tree/tokenizer';
import { ident } from 'css-tree/utils';
import type { ParsedDeclaration, ParsedStyleRule } from './parsed-stylesheet.js';
import { declarationSequence } from './validate-declarations.js';

/** Only complete, already custom-property identifiers participate. Never case-fold or emit this key. */
export function propertyNameKey(property: string): string {
  if (!property.startsWith('--') || !property.includes('\\')) return property;
  let key = property;
  tokenize(property, (type, start, end) => {
    if (type === tokenTypes.Ident && start === 0 && end === property.length) key = ident.encode(ident.decode(property));
  });
  return key;
}

/** Group on the full authored rule, not a pruned subset. Admission used exact-spelling groups. */
export function atomicCustomPropertyGroups(rules: readonly ParsedStyleRule[]) {
  const groups = new Map<ParsedDeclaration, readonly ParsedDeclaration[]>();
  const byMember = new Map<ParsedDeclaration, ParsedDeclaration | undefined>();
  for (const { declarations } of rules) {
    if (!declarations.some(d => d.property.startsWith('--') && d.property.includes('\\'))) continue;
    for (let start = 0; start < declarations.length;) {
      const first = declarations[start]!;
      if (!first.property.startsWith('--')) { start++; continue; }
      const key = propertyNameKey(first.property);
      let end = start + 1;
      while (end < declarations.length && declarations[end]!.important === first.important &&
        propertyNameKey(declarations[end]!.property) === key) end++;
      const last = declarations[end - 1]!;
      if (end - start > 1 && !byMember.has(last)) {
        const members = declarations.slice(start, end);
        const group = { ...last, fallbacks: members.flatMap(declarationSequence).slice(0, -1) };
        groups.set(group, members);
        for (const d of members) byMember.set(d, d === last ? group : undefined);
      }
      start = end;
    }
  }
  return { groups, emitted: (d: ParsedDeclaration) => byMember.has(d) ? byMember.get(d) : d };
}

/** Alias spelling alone does not prove that a browser will accept a later value. */
export function mixedCustomPropertyKeys(declarations: readonly { property: string }[]): ReadonlySet<string> {
  const first = new Map<string, string>(), mixed = new Set<string>();
  for (const { property } of declarations) {
    if (!property.startsWith('--')) continue;
    const key = propertyNameKey(property);
    if (!first.has(key)) first.set(key, property);
    else if (first.get(key) !== property) mixed.add(key);
  }
  return mixed;
}
