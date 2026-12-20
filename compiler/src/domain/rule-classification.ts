import type { ParsedSelectorNode, ParsedStyleRule } from './parsed-stylesheet.js';

type OwnershipNodeShape = Pick<
  ParsedSelectorNode,
  'states' | 'attributes' | 'hasConditions' | 'pseudoElement' | 'tagPrefix' | 'externalQualifiers'
>;

type OwnershipShape = {
  relations: readonly string[];
  nodes: readonly OwnershipNodeShape[];
};

export function pseudoSubject(rule: ParsedStyleRule): string | null {
  const node = rule.nodes.at(-1);
  return rule.nativeSubject ?? node?.pseudoSubject ?? node?.pseudoElement ?? null;
}

export function hasNodeDomTests(node: OwnershipNodeShape): boolean {
  return (
    node.states.length > 0 ||
    node.attributes.length > 0 ||
    Boolean(node.tagPrefix) ||
    Boolean(node.externalQualifiers?.length)
  );
}

export function isAncestorStateRule(rule: ParsedStyleRule): boolean {
  return (
    rule.relations.every((relation) => relation === 'descendant') &&
    rule.nodes.slice(0, -1).some((node) => node.states.length > 0)
  );
}

export function isAncestorAttributeRule(rule: ParsedStyleRule): boolean {
  return (
    rule.relations.every((relation) => relation === 'descendant') &&
    rule.nodes
      .slice(0, -1)
      .some(
        (node) =>
          node.attributes.length > 0 ||
          Boolean(node.tagPrefix) ||
          Boolean(node.externalQualifiers?.length)
      )
  );
}

export function isObservedRule(rule: Pick<OwnershipShape, 'nodes'>): boolean {
  return rule.nodes.some((node) => node.hasConditions.length > 0);
}

export function isStructuralRuntimeRule(rule: ParsedStyleRule): boolean {
  return rule.relations.some((relation) => relation !== 'descendant') && !isObservedRule(rule);
}

export function isLocalElementRule(rule: ParsedStyleRule): boolean {
  return (
    !rule.hasExplicitGlobal &&
    !rule.externalTarget &&
    !rule.externalCondition &&
    rule.nodes.every((n) => !n.pseudoElement && !n.hasConditions.length)
  );
}

export function isOwnedCurrentSubject(rule: ParsedStyleRule): boolean {
  return (
    !rule.externalTarget &&
    !rule.externalCondition &&
    rule.relations.every((r) => r === 'descendant') &&
    rule.nodes.every((node, index) => {
      if (
        node.pseudoElement ||
        node.hasConditions.length > 0 ||
        node.tagPrefix ||
        node.externalQualifiers?.length
      ) {
        return false;
      }
      if (index === rule.nodes.length - 1) {
        return node.states.every((state) => !state.includes('('));
      }
      return !node.states.length && !node.attributes.length;
    })
  );
}

export function isCurrentAttributeRule(rule: ParsedStyleRule): boolean {
  return (
    rule.relations.every((relation) => relation === 'descendant') &&
    hasNodeDomTests(rule.nodes.at(-1)!) &&
    rule.nodes.slice(0, -1).every((node) => !hasNodeDomTests(node)) &&
    !isObservedRule(rule) &&
    rule.nodes.every((node) => node.pseudoElement === null)
  );
}

export function isPseudoElementRule(rule: OwnershipShape): boolean {
  return (
    rule.relations.every((relation) => relation === 'descendant') &&
    Boolean(rule.nodes.at(-1)?.pseudoElement) &&
    rule.nodes.slice(0, -1).every((node) => node.pseudoElement === null) &&
    !isObservedRule(rule)
  );
}

export function isCurrentStateRule(rule: ParsedStyleRule): boolean {
  return (
    rule.relations.every((relation) => relation === 'descendant') &&
    rule.nodes.at(-1)!.states.length > 0 &&
    rule.nodes.slice(0, -1).every((node) => !hasNodeDomTests(node)) &&
    rule.nodes.every(
      (node) => node.attributes.length === 0 && !node.tagPrefix && !node.externalQualifiers?.length
    ) &&
    !isObservedRule(rule) &&
    rule.nodes.every((node) => node.pseudoElement === null)
  );
}

export function isPureOwnershipRule(rule: OwnershipShape): boolean {
  return (
    rule.relations.every((relation) => relation === 'descendant') &&
    rule.nodes.every(
      (node) =>
        !hasNodeDomTests(node) && node.hasConditions.length === 0 && node.pseudoElement === null
    )
  );
}
