import type { GssDiagnostic } from '../public-types.js';
import { propertySpelling } from './declaration-name.js';
import { admittedPropertiesMayOverlap } from './module-order-policy.js';
import type { ParsedDeclaration, ParsedStyleRule } from './parsed-stylesheet.js';
import { isLocalElementRule, isPureOwnershipRule, pseudoSubject } from './rule-classification.js';

export function declarationSequence(declaration: ParsedDeclaration): readonly ParsedDeclaration[] {
  const { fallbacks = [], important, value, source } = declaration;
  return [
    ...fallbacks.map((entry) => ({ ...entry, important })),
    { property: propertySpelling(declaration), value, source, important }
  ];
}

export function groupAdjacentDeclarations<T extends { declarations: readonly ParsedDeclaration[] }>(
  rules: readonly T[]
): readonly T[] {
  const groups = new Map<ParsedDeclaration, ParsedDeclaration>();
  return rules.map((rule) => {
    const declarations: ParsedDeclaration[] = [];
    for (const declaration of rule.declarations) {
      const previous = declarations.at(-1);
      if (
        previous?.property === declaration.property &&
        previous.important === declaration.important
      ) {
        const group = groups.get(declaration) ?? {
          ...declaration,
          fallbacks: [
            ...(previous.fallbacks ?? []),
            {
              property: propertySpelling(previous),
              value: previous.value,
              source: previous.source
            }
          ]
        };
        groups.set(declaration, group);
        declarations[declarations.length - 1] = group;
      } else {
        declarations.push(declaration);
      }
    }
    return declarations.length === rule.declarations.length ? rule : { ...rule, declarations };
  });
}

/**
 * Identify rules whose intra-rule or cross-rule declarations require exact authored slot preservation
 * (e.g. non-adjacent fallbacks `.a { margin: 1px; margin-left: 9px; margin: 2px }`, `all: unset` resets,
 * or competing external selector ties). Never emits GSS1204 blocking errors!
 */
export function planDeclarationSequences(rules: readonly ParsedStyleRule[]) {
  const hasNonAdjacentOverlap = collectNonAdjacentOverlaps(rules);
  const orderedRules = new Set<ParsedStyleRule>();
  const diagnostics: GssDiagnostic[] = [];
  const external = rules.filter((r) => r.externalTarget || r.externalCondition);

  const scoped = rules.filter((rule) => rule.nodes.length > 0);
  const flatMixed =
    external.length > 0 &&
    external.length < scoped.length &&
    scoped.every(
      (rule) =>
        rule.nodes.length === 1 &&
        (isLocalElementRule(rule) || (Boolean(rule.externalCondition) && isPureOwnershipRule(rule)))
    );

  if (flatMixed) {
    return { orderedRules: new Set(rules), diagnostics, flatMixed };
  }
  if (!hasNonAdjacentOverlap.size && !external.length) {
    return { orderedRules, diagnostics, flatMixed };
  }

  const queue = [...hasNonAdjacentOverlap];
  for (const seed of queue) {
    orderedRules.add(seed);
  }
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i]!;
    for (const candidate of rules) {
      if (!orderedRules.has(candidate) && rulesShareSubjectOverlap(current, candidate)) {
        orderedRules.add(candidate);
        queue.push(candidate);
      }
    }
  }

  collectExternalOverlapComponents(rules, external, hasNonAdjacentOverlap, orderedRules);
  return { orderedRules, diagnostics, flatMixed };
}

function collectNonAdjacentOverlaps(rules: readonly ParsedStyleRule[]): Set<ParsedStyleRule> {
  const hasNonAdjacentOverlap = new Set<ParsedStyleRule>();
  for (const rule of rules) {
    for (let i = 0; i < rule.declarations.length; i += 1) {
      const a = rule.declarations[i]!;
      const overlapsLater = rule.declarations
        .slice(i + 1)
        .some(
          (b) =>
            a.important === b.important &&
            (a.property === b.property ||
              a.property === 'all' ||
              b.property === 'all' ||
              (!rule.nodes.length && admittedPropertiesMayOverlap(a.property, b.property)))
        );
      if (overlapsLater) {
        hasNonAdjacentOverlap.add(rule);
        break;
      }
    }
  }
  return hasNonAdjacentOverlap;
}

function cascadeSubject(rule: ParsedStyleRule): string {
  return rule.externalTarget
    ? `ext:${rule.externalTarget.selector}`
    : `el:${pseudoSubject(rule) ?? ''}`;
}

function rulesShareSubjectOverlap(a: ParsedStyleRule, b: ParsedStyleRule): boolean {
  return (
    cascadeSubject(a) === cascadeSubject(b) &&
    a.declarations.some((d) =>
      b.declarations.some((other) => admittedPropertiesMayOverlap(d.property, other.property))
    )
  );
}

function collectExternalOverlapComponents(
  rules: readonly ParsedStyleRule[],
  external: readonly ParsedStyleRule[],
  hasNonAdjacentOverlap: ReadonlySet<ParsedStyleRule>,
  orderedRules: Set<ParsedStyleRule>
): void {
  const pending = new Set(external);
  for (const first of external) {
    if (!pending.delete(first)) {
      continue;
    }
    const component = [first];
    for (const rule of component) {
      for (const other of pending) {
        if (!rulesShareSubjectOverlap(rule, other) && !rulesShareSubjectOverlap(other, rule)) {
          continue;
        }
        pending.delete(other);
        component.push(other);
      }
    }
    if (component.length === 1 && !hasNonAdjacentOverlap.has(first)) {
      const hasSelfOverlap = first.declarations.some((a, i) =>
        first.declarations
          .slice(i + 1)
          .some((b) => admittedPropertiesMayOverlap(a.property, b.property))
      );
      if (!hasSelfOverlap) {
        continue;
      }
    }
    for (const rule of component) {
      orderedRules.add(rule);
    }
    // Include any local rules on the same cascade subject that overlap with this external component.
    for (const other of rules) {
      if (
        !orderedRules.has(other) &&
        component.some((ext) => rulesShareSubjectOverlap(ext, other))
      ) {
        orderedRules.add(other);
      }
    }
  }
}
