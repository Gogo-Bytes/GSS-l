import type { Attribute, ClassName, Combinator, Node, Pseudo } from 'postcss-selector-parser';
import { isClassSelector, serializeIdentifier, trimCssWhitespace } from '../domain/css-syntax.js';
import type { ParsedAttributeCondition, ParsedHasCondition } from '../domain/parsed-stylesheet.js';

const selectorListStates = new Set(['not', 'is', 'where']);

export function isClassNode(node: Node): node is ClassName {
  return node.type === 'class' && isClassSelector(node.toString());
}

export function parseHasConditions(pseudo: Pseudo): readonly ParsedHasCondition[] | undefined {
  const conditions: ParsedHasCondition[] = [];
  for (const selector of pseudo.nodes) {
    const condition = parseHasSelector(selector.nodes);
    if (!condition) {
      return undefined;
    }
    conditions.push(condition);
  }
  return conditions.length > 0 ? conditions : undefined;
}

const HAS_COMBINATORS: Record<string, ParsedHasCondition['relation']> = {
  '': 'descendant',
  '>': 'child',
  '+': 'adjacent',
  '~': 'general-sibling'
};

function parseHasSelector(nodes: readonly Node[]): ParsedHasCondition | undefined {
  let index = 0;
  let relation: ParsedHasCondition['relation'] = 'descendant';
  if (nodes[index]?.type === 'combinator') {
    const mapped = HAS_COMBINATORS[trimCssWhitespace((nodes[index] as Combinator).value)];
    if (!mapped) {
      return undefined;
    }
    relation = mapped;
    index += 1;
  }

  const observedNodes = nodes.slice(index);
  const observed = observedNodes[0];
  if (!observed) {
    return undefined;
  }

  if (isClassNode(observed)) {
    const localClass = parseObservedLocalClass(relation, observed, observedNodes);
    if (localClass) {
      return localClass;
    }
  }

  const residual = parseSingleObservedResidual(relation, observedNodes);
  if (residual) {
    return residual;
  }

  return {
    relation,
    observedResidual: observedNodes.map((n) => n.toString()).join(''),
    nativeSpecificity: true
  };
}

function parseObservedLocalClass(
  relation: ParsedHasCondition['relation'],
  observed: ClassName,
  observedNodes: readonly Node[]
): ParsedHasCondition | undefined {
  if (observedNodes.length === 1) {
    return { relation, observedClass: observed.value };
  }
  const second = observedNodes[1];
  if (
    observedNodes.length === 2 &&
    second?.type === 'pseudo' &&
    second.nodes.length === 0 &&
    !second.value.startsWith('::') &&
    second.value !== ':global'
  ) {
    return {
      relation,
      observedClass: observed.value,
      observedState: second.value.slice(1)
    };
  }
  return undefined;
}

function parseSingleObservedResidual(
  relation: ParsedHasCondition['relation'],
  observedNodes: readonly Node[]
): ParsedHasCondition | undefined {
  if (observedNodes.length !== 1) {
    return undefined;
  }
  const observed = observedNodes[0]!;
  if (
    observed.type === 'pseudo' &&
    observed.value === ':global' &&
    observed.nodes.length === 1 &&
    observed.nodes[0]!.nodes.length > 0 &&
    observed.nodes[0]!.nodes.every(isClassNode)
  ) {
    return {
      relation,
      observedResidual: observed.toString(),
      observedResidualClassCount: observed.nodes[0]!.nodes.length
    };
  }
  if (observed.type === 'tag' && observed.namespace === undefined) {
    return { relation, observedResidual: serializeIdentifier(observed.value) };
  }
  if (observed.type === 'attribute') {
    return { relation, observedResidual: observed.toString() };
  }
  if (
    observed.type === 'pseudo' &&
    observed.nodes.length === 0 &&
    !observed.value.startsWith('::')
  ) {
    return { relation, observedResidual: observed.value };
  }
  return undefined;
}

export function parseFunctionalState(pseudo: Pseudo): string {
  const name = pseudo.value.slice(1);
  if (!selectorListStates.has(name)) {
    return pseudo.toString().slice(1);
  }
  const branches: string[] = [];
  for (const selector of pseudo.nodes) {
    const clone = selector.clone();
    if (clone.nodes[0]) {
      clone.nodes[0].spaces.before = '';
    }
    if (clone.nodes.at(-1)) {
      clone.nodes.at(-1)!.spaces.after = '';
    }
    const text = clone.toString();
    if (text) {
      branches.push(text);
    }
  }
  const canonical = [...new Set(branches)].sort();
  return canonical.length > 0 ? `${name}(${canonical.join(',')})` : pseudo.toString().slice(1);
}

export function parseAttributeCondition(node: Attribute): ParsedAttributeCondition {
  if (node.insensitive === undefined && node.namespace === undefined) {
    if (node.operator === undefined && node.value === undefined) {
      return { attribute: node.attribute, operator: null };
    }
    if (node.operator === '=' && typeof node.value === 'string') {
      return {
        attribute: node.attribute,
        operator: '=',
        value: node.value
      };
    }
  }
  return { operator: 'native', selector: node.toString() };
}
