import {
  boxValueSyntax,
  hasInvalidBoxWhitespace,
  isPixelLengthOrZero
} from './box-shorthand-values.js';
import { declarationSequence } from './validate-declarations.js';
import type { ParsedDeclaration, ParsedStyleRule } from './parsed-stylesheet.js';
import { propertiesMayOverlapForModuleOrder } from './module-order-policy.js';

const boxShorthands = ['margin', 'padding', 'inset', 'scroll-margin', 'scroll-padding'] as const;
// Expansion eligibility is separate from the property-effect registry: known
// effects alone do not prove value distribution or alias isolation is safe.
const boxExpansions = [
  ...boxShorthands.flatMap((family) =>
    ([undefined, 'inline', 'block'] as const).map((axis) => {
      const shorthand = axis ? `${family}-${axis}` : family;
      return {
        shorthand,
        allowCrossScope: true,
        isolateAliases: axis !== undefined || family.startsWith('scroll-')
      };
    })
  ),
  {
    shorthand: 'border-width',
    allowCrossScope: false,
    isolateAliases: true
  }
].map((policy) => ({ ...policy, syntax: boxValueSyntax(policy.shorthand) }));

// Only simple numeric components are distributable. CSS Syntax preprocesses CR and FF to LF.
const valueComponents = (value: string) => value.match(/[^ \t\n\f\r]+/g) ?? [];

/** Only proven parse-time failures can be ignored before planning winners. */
export function discardInvalidBoxWrites(
  rules: readonly ParsedStyleRule[],
  filterNegativePadding: boolean
): readonly ParsedStyleRule[] {
  const filtered = new Map<ParsedDeclaration, readonly ParsedDeclaration[]>();
  return rules.map((rule) => {
    const declarations = rule.declarations.flatMap((declaration) => {
      const cached = filtered.get(declaration);
      if (cached) {
        return cached;
      }
      const sequence = declarationSequence(declaration);
      const kept = !filterNegativePadding
        ? sequence
        : sequence.filter(({ property, value }) => {
            const max =
              property === 'padding'
                ? 4
                : property === 'padding-inline' || property === 'padding-block'
                  ? 2
                  : /^padding-(?:top|right|bottom|left|inline-start|inline-end|block-start|block-end)$/.test(
                        property
                      )
                    ? 1
                    : 0;
            if (!max) {
              return true;
            }
            const values = valueComponents(value);
            if (values.length > max || !values.every(isPixelLengthOrZero)) {
              return true;
            }
            return !values.some((entry) => /px$/i.test(entry) && Number.parseFloat(entry) < 0);
          });
      const last = kept.at(-1);
      // A bad final alternative does not invalidate the rest of its fallback group.
      const result =
        !last || kept.every(({ property, value }) => hasInvalidBoxWhitespace(property, value))
          ? []
          : kept.length === sequence.length
            ? [declaration]
            : [
                {
                  ...last,
                  ...(kept.length > 1
                    ? {
                        fallbacks: kept
                          .slice(0, -1)
                          .map(({ property, value, source }) => ({ property, value, source }))
                      }
                    : {})
                }
              ];
      filtered.set(declaration, result);
      return result;
    });
    return declarations.every((declaration, index) => declaration === rule.declarations[index]) &&
      declarations.length === rule.declarations.length
      ? rule
      : { ...rule, declarations };
  });
}

export function expandSafeBoxRules(rules: readonly ParsedStyleRule[]): readonly ParsedStyleRule[] {
  return boxExpansions.reduce((current, policy) => expandBox(current, policy), rules);
}

function expandBox(
  rules: readonly ParsedStyleRule[],
  policy: (typeof boxExpansions)[number]
): readonly ParsedStyleRule[] {
  const { shorthand, allowCrossScope, isolateAliases, syntax } = policy;
  if (!syntax) {
    return rules;
  }
  const declarations = [...new Set(rules.flatMap((rule) => rule.declarations))];
  const isSide = (property: string) => syntax.properties.includes(property);
  if (
    declarations.some(
      (declaration) =>
        declaration.fallbacks?.length &&
        propertiesMayOverlapForModuleOrder(declaration.property, shorthand)
    )
  ) {
    return rules;
  }
  // Scroll boxes, logical axes and border widths require alias isolation even
  // within one rule. Logical expansion writes start/end, never mapped physical
  // sides. See PROPERTY-ORDER-DESIGN.md for the fallback and direction contract.
  if (
    isolateAliases &&
    declarations.some(
      ({ property }) =>
        property !== shorthand &&
        !isSide(property) &&
        propertiesMayOverlapForModuleOrder(property, shorthand)
    )
  ) {
    return rules;
  }
  // Selector-list branches share declaration identity, including after expansion.
  const expanded = new Map<ParsedDeclaration, readonly ParsedDeclaration[]>();
  const replacementFor = (declaration: ParsedDeclaration) => {
    const cached = expanded.get(declaration);
    if (cached) {
      return cached;
    }
    const writes = syntax.distribute(valueComponents(declaration.value));
    if (!writes) {
      return undefined;
    }
    const replacement = writes.map((write) => ({ ...declaration, ...write }));
    expanded.set(declaration, replacement);
    return replacement;
  };
  // Cross-scope ranks preserve authored order only with proven static competing
  // values and no other participating alias.
  const crossScopeSafe =
    allowCrossScope &&
    rules.every(
      (rule) => rule.nodes.length === 1 && rule.layer === null && rule.conditions.length === 0
    ) &&
    declarations.some(({ property }) => isSide(property)) &&
    declarations.every((declaration) => {
      if (declaration.property === shorthand) {
        return replacementFor(declaration) !== undefined;
      }
      if (isSide(declaration.property)) {
        return syntax.acceptsComponent(declaration.value);
      }
      return !propertiesMayOverlapForModuleOrder(declaration.property, shorthand);
    });
  // Same-rule-only expansion must not change competition with another authored
  // rule. Selector-list branches share declaration objects and remain eligible.
  const competingDeclarations = allowCrossScope
    ? []
    : declarations.filter(({ property }) =>
        propertiesMayOverlapForModuleOrder(property, shorthand)
      );
  return rules.map((rule) => {
    if (competingDeclarations.some((entry) => !rule.declarations.includes(entry))) {
      return rule;
    }
    const shorthands = rule.declarations.filter(({ property }) => property === shorthand);
    const longhands = rule.declarations.filter(({ property }) => isSide(property));
    if (
      shorthands.length !== 1 ||
      (!crossScopeSafe && longhands.length === 0) ||
      longhands.some(({ value }) => !syntax.acceptsComponent(value))
    ) {
      return rule;
    }
    const declaration = shorthands[0]!;
    const replacement = replacementFor(declaration);
    if (!replacement) {
      return rule;
    }
    return {
      ...rule,
      declarations: rule.declarations.flatMap((entry) =>
        entry === declaration ? replacement : [entry]
      )
    };
  });
}
