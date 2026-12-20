import type { ParsedStyleRule } from './parsed-stylesheet.js';
import { boundPredicates } from './selector-bindings.js';
import type { OrderOccurrence } from './order-occurrences.js';
import { strictlyRefines } from './plan-structural-relations.js';
import { getOwnershipPath, matchesOwnedTarget } from './ownership-path.js';
import { propertiesMayOverlapForModuleOrder } from './module-order-policy.js';

const context = (target: readonly string[], source?: readonly string[]) =>
  JSON.stringify([target, source]);
const tests = ({ instance }: OrderOccurrence) =>
  boundPredicates({ rule: instance.rule, witnesses: instance.witnesses ?? [] });

/** Only proven ownership/structural relations form semantic edges; authored order is not an edge. */
function isOpaqueRule(rule: ParsedStyleRule): boolean {
  return Boolean(
    !rule.nodes.length ||
    rule.externalTarget ||
    rule.externalCondition ||
    rule.nodes.some((node) => node.hasConditions.length)
  );
}

function occurrenceStrength({ instance }: OrderOccurrence): string | undefined {
  if (instance.rule.functionalStrength) {
    return instance.rule.functionalStrength;
  }
  const hasPureSelectorNodes =
    instance.witnesses &&
    !isOpaqueRule(instance.rule) &&
    instance.rule.nodes.every((n) => !n.pseudoElement && !n.states.some((s) => s.includes('(')));
  return hasPureSelectorNodes ? `0,${instance.specificity},0` : undefined;
}

function collectTiedStrengths(family: readonly OrderOccurrence[]): Set<string> {
  // Weak refinements must not lift just one competitor, within one target or across composable scopes.
  const independent = (a: OrderOccurrence, b: OrderOccurrence) =>
    isOpaqueRule(a.instance.rule) !== isOpaqueRule(b.instance.rule) ||
    context(a.instance.targetPath) !== context(b.instance.targetPath) ||
    (!strictlyRefines(a.instance, b.instance) &&
      !strictlyRefines(b.instance, a.instance) &&
      (JSON.stringify(tests(a)) !== JSON.stringify(tests(b)) ||
        JSON.stringify(a.instance.rule.relations) !== JSON.stringify(b.instance.rule.relations)));

  const tiedStrengths = new Set<string>();
  for (const a of family) {
    const band = occurrenceStrength(a);
    if (
      band !== undefined &&
      !tiedStrengths.has(band) &&
      family.some(
        (b) =>
          b.declaration !== a.declaration &&
          propertiesMayOverlapForModuleOrder(a.propertyKey, b.propertyKey) &&
          occurrenceStrength(b) === band &&
          independent(a, b)
      )
    ) {
      tiedStrengths.add(band);
    }
  }
  return tiedStrengths;
}

function samePseudoStrength(a: OrderOccurrence, b: OrderOccurrence): boolean {
  const pseudo = a.instance.rule.nodes.at(-1)?.pseudoElement;
  if (!pseudo) {
    return true;
  }
  // A host state can tie a state on the part itself. Only equal tails
  // allow us to compare host refinements without reordering that tie.
  if (pseudo !== b.instance.rule.nodes.at(-1)?.pseudoElement) {
    return false;
  }
  const left = occurrenceStrength(a);
  const right = occurrenceStrength(b);
  return left !== undefined && right !== undefined
    ? left === right
    : a.instance.specificity === b.instance.specificity;
}

export function semanticOrderHeights(
  family: readonly OrderOccurrence[],
  withinNativeStrength = false
): ReadonlyMap<OrderOccurrence, number> {
  const tiedStrengths = withinNativeStrength ? collectTiedStrengths(family) : new Set<string>();
  const precedes = (a: OrderOccurrence, b: OrderOccurrence) => {
    // The browser already resolves unequal strengths. Do not carry that edge into an unrelated native tie.
    if (withinNativeStrength) {
      const left = occurrenceStrength(a),
        right = occurrenceStrength(b);
      if (left !== undefined && right !== undefined && left !== right && tiedStrengths.has(right)) {
        return false;
      }
    }
    if (
      !samePseudoStrength(a, b) ||
      isOpaqueRule(a.instance.rule) ||
      isOpaqueRule(b.instance.rule) ||
      !propertiesMayOverlapForModuleOrder(a.propertyKey, b.propertyKey) ||
      context(a.instance.targetPath) !== context(b.instance.targetPath)
    ) {
      return false;
    }
    // A target predicate cannot erase the broader authored ownership requirement.
    if (
      matchesOwnedTarget(
        getOwnershipPath(a.instance.rule.nodes),
        getOwnershipPath(b.instance.rule.nodes)
      ) &&
      strictlyRefines(b.instance, a.instance)
    ) {
      return true;
    }
    // Equivalent predicates retain the owned-resolution specificity proof.
    return (
      !strictlyRefines(a.instance, b.instance) &&
      a.instance.rule.relations.every((relation) => relation === 'descendant') &&
      b.instance.rule.relations.every((relation) => relation === 'descendant') &&
      context(a.instance.targetPath, a.instance.sourcePath) ===
        context(b.instance.targetPath, b.instance.sourcePath) &&
      JSON.stringify(tests(a)) === JSON.stringify(tests(b)) &&
      a.instance.specificity < b.instance.specificity
    );
  };
  const heights = new Map<OrderOccurrence, number>();
  const visiting = new Set<OrderOccurrence>();
  const height = (occurrence: OrderOccurrence): number => {
    const cached = heights.get(occurrence);
    if (cached !== undefined) {
      return cached;
    }
    if (visiting.has(occurrence)) {
      throw new Error('Cyclic module semantic ordering constraints');
    }
    visiting.add(occurrence);
    const value = family
      .filter((other) => precedes(other, occurrence))
      .reduce((maximum, other) => Math.max(maximum, height(other) + 1), 0);
    visiting.delete(occurrence);
    heights.set(occurrence, value);
    return value;
  };
  for (const occurrence of family) {
    height(occurrence);
  }
  return heights;
}
