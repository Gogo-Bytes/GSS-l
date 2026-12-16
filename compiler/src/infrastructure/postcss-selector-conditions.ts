import type { Attribute, ClassName, Combinator, Node, Pseudo } from 'postcss-selector-parser';
import { serializeIdentifier, trimCssWhitespace } from '../domain/css-syntax.js';
import type { ParsedAttributeCondition, ParsedHasCondition } from '../domain/parsed-stylesheet.js';

const selectorListStates = new Set(['not', 'is', 'where']);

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

function parseHasSelector(nodes: readonly Node[]): ParsedHasCondition | undefined {
  let index = 0;
  let relation: ParsedHasCondition['relation'] = 'descendant';
  if (nodes[index]?.type === 'combinator') {
    const raw = trimCssWhitespace((nodes[index] as Combinator).value);
    if (raw === '>') {
      relation = 'child';
    } else if (raw === '+') {
      relation = 'adjacent';
    } else if (raw === '~') {
      relation = 'general-sibling';
    } else if (raw !== '') {
      return undefined;
    }
    index += 1;
  }

  const observedNodes = nodes.slice(index);
  const observed = observedNodes[0];
  if (!observed) {
    return undefined;
  }

  // Simple single local class with optional parameterless state: `.child` or `.child:checked`
  if (
    observed.type === 'class' &&
    (observedNodes.length === 1 ||
      (observedNodes.length === 2 &&
        observedNodes[1]!.type === 'pseudo' &&
        observedNodes[1]!.nodes.length === 0 &&
        !observedNodes[1]!.value.startsWith('::') &&
        observedNodes[1]!.value !== ':global'))
  ) {
    const stateNode = observedNodes[1];
    const stateVal =
      stateNode && stateNode.type === 'pseudo' ? stateNode.value.slice(1) : undefined;
    return {
      relation,
      observedClass: (observed as ClassName).value,
      ...(stateVal ? { observedState: stateVal } : {})
    };
  }

  if (
    observedNodes.length === 1 &&
    observed.type === 'pseudo' &&
    observed.value === ':global' &&
    observed.nodes.length === 1 &&
    observed.nodes[0]!.nodes.length > 0 &&
    observed.nodes[0]!.nodes.every((part) => part.type === 'class')
  ) {
    return {
      relation,
      observedResidual: observed.toString(),
      observedResidualClassCount: observed.nodes[0]!.nodes.length
    };
  }

  if (observedNodes.length === 1 && observed.type === 'tag' && observed.namespace === undefined) {
    return {
      relation,
      observedResidual: serializeIdentifier(observed.value)
    };
  }

  if (observedNodes.length === 1 && observed.type === 'attribute') {
    return {
      relation,
      observedResidual: observed.toString()
    };
  }

  if (
    observedNodes.length === 1 &&
    observed.type === 'pseudo' &&
    observed.nodes.length === 0 &&
    !observed.value.startsWith('::')
  ) {
    return {
      relation,
      observedResidual: observed.value
    };
  }

  return {
    relation,
    observedResidual: observedNodes.map((n) => n.toString()).join(''),
    nativeSpecificity: true
  };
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
