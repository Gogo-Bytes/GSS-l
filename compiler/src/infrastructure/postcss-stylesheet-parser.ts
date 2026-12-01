import { selectorSpecificity } from '@csstools/selector-specificity';
import { ident } from 'css-tree/utils';
import { tokenize, tokenTypes } from 'css-tree/tokenizer';
import postcss, { CssSyntaxError, type Declaration } from 'postcss';
import PreviousMap from 'postcss/lib/previous-map';
import Parser from 'postcss/lib/parser';
import postcssNesting from 'postcss-nesting';
import selectorParser, {
  type Attribute,
  type ClassName,
  type Combinator,
  type Node,
  type Pseudo
} from 'postcss-selector-parser';
import { isPureOwnershipRule } from '../domain/rule-classification.js';
import { isSupportedPseudoElement } from '../domain/pseudo-element-capabilities.js';
import { isSupportedPseudoState } from '../domain/pseudo-state-capabilities.js';
import type { GssDiagnostic, GssSourceRange } from '../public-types.js';

import type {
  ParsedDeclaration, SelectorRelation, ParsedAttributeCondition, ParsedHasCondition, ParsedHasGroup,
  ParsedCondition, ParsedStyleRule, ParsedPropertyRegistration, ParsedKeyframesRegistration,
  ParsedFontFaceResource, ParsedGlobalResource, SourceSpan
} from '../domain/parsed-stylesheet.js';
import type { ParsedStylesheet } from '../application/css-parser-port.js';

export function parseStylesheet(id: string, source: string): ParsedStylesheet {
  try {
    return parseAndNormalizeStylesheet(id, source);
  } catch (error) {
    // Rule.error gives selector-parser the same typed author-error channel as PostCSS.
    // Invariant failures and unexpected adapter errors must still escape.
    if (!(error instanceof CssSyntaxError)) throw error;
    return syntaxFailure(id, syntaxErrorRange(error, source));
  }
}

function syntaxFailure(id: string, range?: GssSourceRange): ParsedStylesheet {
  return {
    rules: [],
    resources: [],
    diagnostics: [{
      code: 'GSS1001', severity: 'error', phase: 'parse',
      message: 'Invalid CSS syntax.', id,
      ...(range ? { range } : {})
    }]
  };
}

function syntaxErrorRange(error: CssSyntaxError, source: string): GssSourceRange | undefined {
  const bom = /^[\uFEFF\uFFFE]/.test(source) ? 1 : 0;
  const css = source.slice(bom);
  // .line/.column/.source may refer to an upstream map. Only Input coordinates
  // whose text matches the actual caller input can locate this diagnostic.
  const input = error.input;
  if (!input || input.source !== css) return undefined;
  const lines = css.split('\n');
  const offset = (line: number | undefined, column: number | undefined): number | undefined => {
    if (line === undefined || column === undefined ||
      !Number.isInteger(line) || !Number.isInteger(column) || line < 1 || column < 1) return undefined;
    const text = lines[line - 1];
    if (text === undefined || column > text.length + 1) return undefined;
    const position = bom + lines.slice(0, line - 1).reduce((size, part) => size + part.length + 1, 0) + column - 1;
    // Never turn an upstream half-surrogate coordinate into a fabricated highlight.
    if (/[\uD800-\uDBFF]/.test(source.charAt(position - 1)) && /[\uDC00-\uDFFF]/.test(source.charAt(position))) return undefined;
    return position;
  };
  const start = offset(input.line, input.column);
  if (start === undefined) return undefined;
  // A missing end means a reported point, including at EOF, not a guessed token.
  const end = input.endLine === undefined && input.endColumn === undefined
    ? start : offset(input.endLine, input.endColumn);
  return end !== undefined && end >= start ? { start, end } : undefined;
}

function validateInlineSourceMap(source: string): boolean {
  // Use PostCSS's last-annotation discovery without decoding or external-map IO.
  // This exported infrastructure seam keeps encoding/schema handling identical to Input.
  const annotation = new PreviousMap(source, { map: { prev: false } });
  if (!annotation.inline) return false;
  try {
    const map = new PreviousMap(source, {});
    // Input skips the consumer for empty decoded payloads as well.
    if (!map.text) return false;
    map.consumer();
    return true;
  } catch (error) {
    // Inline decoding/consumer validation uses untyped Errors for malformed author data.
    // Only those data operations are enclosed here, never CSS parsing or normalization.
    if (!(error instanceof Error)) throw error;
    throw new CssSyntaxError('Invalid inline source map.');
  }
}

function parseAuthoredStylesheet(id: string, source: string): postcss.Root {
  if (!validateInlineSourceMap(source)) return postcss.parse(source, { from: id });

  // postcss.parse constructs Input internally, leaving no instance-local hook before
  // syntax errors look up lazy mappings. Use its exported Parser only for inline maps.
  const input = new postcss.Input(source, { from: id });
  const consumer = input.map.consumer();
  const originalPositionFor = consumer.originalPositionFor;
  consumer.originalPositionFor = function (...args) {
    try {
      return originalPositionFor.apply(this, args);
    } catch (error) {
      // Only authored map lookup is enclosed, never parsing or Input.error itself.
      if (!(error instanceof Error)) throw error;
      throw new CssSyntaxError('Invalid inline source map.');
    }
  };
  const parser = new Parser(input);
  parser.parse();
  return parser.root;
}

function parseAndNormalizeStylesheet(id: string, source: string): ParsedStylesheet {
  const authored = parseAuthoredStylesheet(id, source);
  const originalSpans = new WeakMap<postcss.Source, SourceSpan>();
  authored.walk((node) => {
    // Discard standalone notes before nesting can split rules around them. Keep marked notices fail-closed.
    if (node.type === 'comment' && !/^!|@(?:license|preserve)\b/i.test(node.text)) {
      node.remove();
      return;
    }
    // Normalize admitted at-keywords before both selector validation and nesting.
    // The prelude can contain case-sensitive author names (layers, keyframes, etc.).
    if (node.type === 'atrule') {
      const name = asciiLowercase(node.name);
      if (isSupportedConditionKind(name) || ['layer', 'keyframes', 'property', 'font-face'].includes(name)) {
        node.name = name;
      }
    }
    const origin = node.source;
    if (!origin?.start || !origin.end) throw new Error('Missing authored CSS source span.');
    // PostCSS removes one leading U+FEFF/U+FFFE before assigning node offsets.
    const inputOffset = origin.input.hasBOM ? 1 : 0;
    originalSpans.set(origin, {
      sourceId: id,
      start: origin.start.offset + inputOffset,
      end: origin.end.offset + inputOffset
    });
  });
  const spanOf: SourceSpanReader = (node) => {
    // PostCSS clones retain the original Source object. Never infer offsets from regenerated CSS.
    const span = node.source && originalSpans.get(node.source);
    if (!span) throw new Error('Normalized CSS node has no original source span.');
    return span;
  };
  let selectorFailure: ParsedStylesheet | undefined;
  authored.walkRules((rule) => {
    // Frame selectors have a separate resource grammar, not a scope selector grammar.
    if (rule.parent?.type === 'atrule' && rule.parent.name === 'keyframes') return;
    // Validate before nesting can discard or rewrite an invalid branch.
    try {
      selectorParser().astSync(rule);
    } catch (error) {
      // Inline-map helper errors have no Input origin: do not assign the rule
      // merely because the lazy map lookup happened inside selector validation.
      if (!(error instanceof CssSyntaxError) || !syntaxErrorRange(error, source)) throw error;
      const { start, end } = spanOf(rule);
      selectorFailure = syntaxFailure(id, { start, end });
      return false;
    }
  });
  if (selectorFailure) return selectorFailure;
  const root = postcss([postcssNesting()]).process(authored, { from: id }).sync().root;

  const diagnostics: GssDiagnostic[] = [];
  const rules: ParsedStyleRule[] = [];
  const resources: ParsedGlobalResource[] = [];

  let sourceOrdinal = 0;
  const visitNodes = (
    nodes: readonly postcss.ChildNode[],
    conditions: readonly ParsedCondition[],
    layer: string | null
  ): void => {
    for (const node of nodes) {
      if (node.type === 'atrule') {
        if (node.name === 'font-face') {
          const fontFace = parseFontFaceResource(node, conditions, layer, spanOf);
          if (!fontFace) {
            diagnostics.push(unsupportedDiagnostic(id, 'Unsupported @font-face resource.'));
          } else {
            resources.push(fontFace);
          }
          continue;
        }
        if (node.name === 'keyframes') {
          const keyframes = parseKeyframesRegistration(node, conditions, layer, spanOf);
          if (!keyframes) {
            diagnostics.push(unsupportedDiagnostic(id, 'Unsupported @keyframes resource.'));
          } else {
            resources.push(keyframes);
          }
          continue;
        }
        if (node.name === 'property') {
          const registration = parsePropertyRegistration(node, conditions, layer, spanOf);
          if (!registration) {
            diagnostics.push(unsupportedDiagnostic(id, 'Unsupported @property registration.'));
          } else {
            resources.push(registration);
          }
          continue;
        }
        if (node.name === 'layer' && node.nodes && isNamedLayer(node.params.trim())) {
          const name = node.params.trim();
          visitNodes(node.nodes, conditions, layer === null ? name : `${layer}.${name}`);
          continue;
        }
        if (!isSupportedConditionKind(node.name) || !node.nodes) {
          diagnostics.push(unsupportedDiagnostic(id, `Unsupported @${node.name} rule.`));
          continue;
        }
        visitNodes(
          node.nodes,
          [...conditions, { kind: node.name, query: node.params.trim() }],
          layer
        );
        continue;
      }
      if (node.type !== 'rule') {
        diagnostics.push(unsupportedDiagnostic(id, `Unsupported top-level ${node.type}.`));
        continue;
      }

      const paths = parseDescendantClassPaths(node);
      if (!paths) {
        const { start, end } = spanOf(node);
        diagnostics.push({
          ...unsupportedDiagnostic(id, `Unsupported selector: ${node.selector}`),
          range: { start, end }
        });
        continue;
      }

      const declarations: ParsedDeclaration[] = [];
      let valid = true;
      for (const child of node.nodes) {
        if (child.type !== 'decl') {
          diagnostics.push(unsupportedDiagnostic(id, `Unsupported nested ${child.type} in ${node.selector}.`));
          valid = false;
          continue;
        }
        declarations.push(toDeclaration(child, spanOf));
      }

      if (valid) {
        for (const path of paths) {
          rules.push({ ...path, conditions, layer, declarations, sourceOrdinal, source: spanOf(node) });
        }
      }
      sourceOrdinal += 1;
    }
  };
  visitNodes(root.nodes, [], null);

  return { rules, resources, diagnostics };
}

function resourceDeclarations(nodes: readonly postcss.ChildNode[], spanOf: SourceSpanReader): ParsedDeclaration[] | undefined {
  const declarations: ParsedDeclaration[] = [];
  for (const child of nodes) {
    if (child.type !== 'decl') return undefined;
    const declaration = toDeclaration(child, spanOf);
    if (declaration.important) return undefined;
    declarations.push(declaration);
  }
  return declarations;
}

function parseFontFaceResource(
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null,
  spanOf: SourceSpanReader
): ParsedFontFaceResource | undefined {
  if (conditions.length > 0 || layer !== null || node.params.trim() || !node.nodes) {
    return undefined;
  }
  const declarations = resourceDeclarations(node.nodes, spanOf);
  if (!declarations) return undefined;
  const descriptors = new Set(declarations.map(({ property }) => property));
  if (!descriptors.has('font-family') || !descriptors.has('src')) return undefined;
  return { kind: 'font-face', declarations, source: spanOf(node) };
}

function parseKeyframesRegistration(
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null,
  spanOf: SourceSpanReader
): ParsedKeyframesRegistration | undefined {
  const name = node.params.trim();
  // <keyframes-name> excludes CSS-wide keywords, `default`, and bare `none`.
  // Quoted names are outside this parser's supported registration grammar.
  if (!/^[-_A-Za-z][-_A-Za-z0-9]*$/.test(name) || !node.nodes ||
    ['none', 'default', 'initial', 'inherit', 'unset', 'revert', 'revert-layer'].includes(name.toLowerCase())) return undefined;

  const frames: ParsedKeyframesRegistration['frames'][number][] = [];
  for (const child of node.nodes) {
    if (child.type !== 'rule') return undefined;
    const selector = asciiLowercase(child.selector.trim());
    if (!isKeyframeSelector(selector)) return undefined;
    const declarations = resourceDeclarations(child.nodes, spanOf);
    if (!declarations) return undefined;
    frames.push({ selector, declarations, source: spanOf(child) });
  }
  return { kind: 'keyframes', name, conditions, layer, frames, source: spanOf(node) };
}

function isKeyframeSelector(selector: string): boolean {
  return selector.split(',').every((part) => {
    const value = part.trim();
    if (value === 'from' || value === 'to') return true;
    let percentage = NaN;
    tokenize(value, (type, start, end) => {
      if (type === tokenTypes.Percentage && start === 0 && end === value.length) {
        percentage = Number(value.slice(0, -1));
      }
    });
    return percentage >= 0 && percentage <= 100;
  });
}

function parsePropertyRegistration(
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null,
  spanOf: SourceSpanReader
): ParsedPropertyRegistration | undefined {
  const name = node.params.trim();
  if (
    conditions.length > 0 ||
    layer !== null ||
    !/^--[-_A-Za-z0-9]+$/.test(name) ||
    !node.nodes
  ) return undefined;

  const declarations = resourceDeclarations(node.nodes, spanOf);
  if (!declarations) return undefined;
  const descriptorNames = declarations.map(({ property }) => property);
  if (
    new Set(descriptorNames).size !== descriptorNames.length ||
    !descriptorNames.includes('syntax') ||
    !descriptorNames.includes('inherits')
  ) return undefined;
  return { kind: 'property', name, declarations, source: spanOf(node) };
}

type ParsedSelectorPath = Pick<ParsedStyleRule, 'nodes' | 'relations' | 'externalTarget' | 'externalCondition' | 'functionalStrength' | 'hasExplicitGlobal'>;

function isNamedLayer(value: string): boolean {
  return /^[-_A-Za-z][-_A-Za-z0-9]*(?:\.[-_A-Za-z][-_A-Za-z0-9]*)*$/.test(value);
}

function isSupportedConditionKind(
  name: string
): name is ParsedCondition['kind'] {
  return name === 'media' || name === 'supports' || name === 'container';
}

const nthStates = new Set(['nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type']);
const literalArgumentStates = new Set(['lang', 'dir']);
const selectorListStates = new Set(['not', 'is', 'where']);

function parseDescendantClassPaths(
  rule: postcss.Rule
): readonly (ParsedSelectorPath & Pick<ParsedStyleRule, 'selector' | 'selectorListGuard'>)[] | undefined {
  const root = selectorParser().astSync(rule);
  root.walkPseudos((pseudo) => {
    const keyword = asciiLowercase(pseudo.value);
    if (keyword === pseudo.value) return;
    const name = keyword.slice(1);
    if (isSupportedPseudoState(name) || selectorListStates.has(name) || literalArgumentStates.has(name) || nthStates.has(name) ||
        keyword === ':has' || (keyword.startsWith('::') && isSupportedPseudoElement(keyword.slice(2)))) {
      pseudo.value = keyword;
    }
  });
  const selectorListGuard = nativeListGuard(root);
  const paths: (ParsedSelectorPath & Pick<ParsedStyleRule, 'selector' | 'selectorListGuard'>)[] = [];
  for (const branch of root.nodes) {
    const path = parseClassPath(branch.nodes);
    if (!path) return undefined;
    let hasExplicitGlobal = false;
    branch.walkPseudos(pseudo => { if (pseudo.value === ':global') hasExplicitGlobal = true; });
    const functionalStrength = hasExplicitGlobal ? undefined : localFunctionalStrength(branch, path);
    paths.push({ ...path, selector: branch.toString(), ...(selectorListGuard && { selectorListGuard }),
      ...(hasExplicitGlobal ? { hasExplicitGlobal: true } : {}),
      ...(functionalStrength && { functionalStrength }) });
  }
  return paths.length > 0 ? paths : undefined;
}

// A never-matching branch still has to parse. Do not turn this into :is() or @supports
// selector(): neither has the parsing semantics of an ordinary style rule's selector list.
function nativeListGuard(root: selectorParser.Root): string | undefined {
  const trailingComma = 'trailingComma' in root && root.trailingComma === true;
  if (!trailingComma && root.nodes.length < 2) return undefined;
  const guards = new Set<string>();
  const plainClass = (node: Node) => node.type === 'class' && /^[ \t\n\r\f]*\.[A-Za-z_][\w-]*[ \t\n\r\f]*$/.test(node.toString());
  for (const branch of root.nodes) {
    const native = branch.clone();
    const globals: Pseudo[] = [];
    native.walkPseudos(node => { if (node.value === ':global' && node.nodes.length === 1) globals.push(node); });
    for (const node of globals.reverse()) node.replaceWith(...[...node.nodes[0]!.nodes]);
    // Skip only plain class syntax. In particular `.123` is not the escaped identifier `.\\31 23`.
    if (native.nodes.every(node => node.type === 'combinator' || plainClass(node))) continue;
    native.walkClasses(node => { if (plainClass(node)) node.value = 'g'; });
    native.first.spaces.before = '';
    guards.add(`, :not(*) ${native}`);
  }
  return [...guards].join('') + (trailingComma ? ',' : '') || undefined;
}

function localFunctionalStrength(branch: selectorParser.Selector, path: ParsedSelectorPath): string | undefined {
  if (path.externalTarget || path.externalCondition || path.nodes.some(n => n.pseudoElement) ||
    !path.nodes.some(n => n.hasConditions.length || n.states.some(s => s.includes('(')))) return undefined;
  const { a, b, c } = selectorSpecificity(branch);
  return `${a},${b},${c}`;
}

function parseClassPath(nodes: readonly Node[]): ParsedSelectorPath | undefined {
  const segments: { name: string; states: string[]; attributes: ParsedAttributeCondition[];
    hasConditions: ParsedHasGroup[]; pseudoElement: string | null }[] = [];
  const relations: SelectorRelation[] = [];
  // Local paths canonicalize state order. Repeated pseudos still contribute native specificity.
  const result = (sortStates: boolean): ParsedSelectorPath => ({
    nodes: segments.map((segment) => ({ ...segment,
      states: sortStates ? [...segment.states].sort() : segment.states })),
    relations,
  });
  let expectClass = true;
  for (const [index, node] of nodes.entries()) {
    if (expectClass && segments.length > 0 && index === nodes.length - 1 &&
      relations.at(-1) === 'descendant' && node.type === 'pseudo' && node.value === ':global') {
      const externalTarget = parseExternalDeclarationTarget(node as Pseudo);
      if (externalTarget !== undefined) return {
        ...result(false), relations: relations.slice(0, -1), externalTarget
      };
    }
    if (!expectClass && index === nodes.length - 1 && node.type === 'pseudo' && node.value === ':global' &&
      node.nodes.length === 1 && node.nodes[0]!.nodes.length > 0 &&
      node.nodes[0]!.nodes.every((part) => part.type === 'class')) {
      const path = result(false), qualifier = node.nodes[0]!;
      return {
        ...path, externalCondition: qualifier.toString(),
        // The emitted selector contains the owned classes and every qualifier class, but not the :global wrapper.
        ...(isPureOwnershipRule(path) && { functionalStrength: `0,${path.nodes.length + qualifier.nodes.length},0` })
      };
    }
    if (expectClass && node.type === 'class') {
      segments.push({ name: (node as ClassName).value, states: [], attributes: [], hasConditions: [], pseudoElement: null });
      expectClass = false;
      continue;
    }
    if (!expectClass && node.type === 'class' && !segments.at(-1)!.pseudoElement) {
      // A compound tests another marker on this element; only a combinator starts a new ownership segment.
      segments.at(-1)!.states.push(`is(.${ident.encode(node.value)})`);
      continue;
    }
    if (!expectClass && node.type === 'pseudo' && node.nodes.length === 0) {
      if (node.value.startsWith('::')) {
        const pseudoElement = node.value.slice(2);
        if (!isSupportedPseudoElement(pseudoElement) || segments.at(-1)?.pseudoElement) return undefined;
        segments.at(-1)!.pseudoElement = pseudoElement;
        continue;
      }
      if (segments.at(-1)?.pseudoElement) return undefined;
      const state = node.value.slice(1);
      if (!isSupportedPseudoState(state)) return undefined;
      segments.at(-1)?.states.push(state);
      continue;
    }
    if (!expectClass && node.type === 'pseudo' && node.value === ':has') {
      const parsedObservations = parseHasConditions(node as Pseudo);
      if (!parsedObservations) return undefined;
      segments.at(-1)?.hasConditions.push({ alternatives: parsedObservations });
      continue;
    }
    if (!expectClass && node.type === 'pseudo' && node.nodes.length > 0) {
      const condition = parseFunctionalState(node as Pseudo);
      if (!condition) return undefined;
      segments.at(-1)?.states.push(condition);
      continue;
    }
    if (!expectClass && node.type === 'attribute') {
      const condition = parseAttributeCondition(node as Attribute);
      if (!condition) return undefined;
      segments.at(-1)?.attributes.push(condition);
      continue;
    }
    if (!expectClass && node.type === 'combinator') {
      const combinator = (node as Combinator).value.trim();
      if (!['', '>', '+', '~'].includes(combinator)) return undefined;
      relations.push(
        combinator === '>'
          ? 'child'
          : combinator === '+'
            ? 'adjacent'
            : combinator === '~'
              ? 'general-sibling'
              : 'descendant'
      );
      expectClass = true;
      continue;
    }
    return undefined;
  }

  return segments.length > 0 && !expectClass ? result(true) : undefined;
}

function parseExternalDeclarationTarget(pseudo: Pseudo): string | undefined {
  if (pseudo.nodes.length !== 1) return undefined;
  const nodes = pseudo.nodes[0]!.nodes;
  if (nodes.length > 0 && nodes.every((node) => node.type === 'class')) return pseudo.nodes[0]!.toString();
  if (nodes.length !== 1) return undefined;
  const target = nodes[0]!;
  if (target.type === 'tag' && target.namespace === undefined) return target.toString();
  if (target.type === 'attribute') {
    const condition = parseAttributeCondition(target as Attribute);
    // Retain CSS escape spelling: JSON string escaping can turn a decoded newline
    // into `\\n`, which CSS parses as the letter n rather than the original value.
    return condition ? target.toString() : undefined;
  }
  return undefined;
}

function parseHasConditions(pseudo: Pseudo): readonly ParsedHasCondition[] | undefined {
  const conditions: ParsedHasCondition[] = [];
  for (const selector of pseudo.nodes) {
    const condition = parseHasSelector(selector.nodes);
    if (!condition) return undefined;
    conditions.push(condition);
  }
  // An external class in a selector list needs a list-maximum specificity
  // proof before it can share the existing observed-branch lowering.
  return conditions.length > 0 && !(conditions.length > 1 &&
    conditions.some((condition) => condition.observedResidual?.startsWith('.')))
    ? conditions : undefined;
}

function parseHasSelector(nodes: readonly Node[]): ParsedHasCondition | undefined {
  let index = 0;
  let relation: ParsedHasCondition['relation'] = 'descendant';
  if (nodes[index]?.type === 'combinator') {
    const runtimeRelation = parseRuntimeRelation((nodes[index] as Combinator).value.trim());
    if (!runtimeRelation) return undefined;
    relation = runtimeRelation;
    index += 1;
  }

  const observedNodes = nodes.slice(index);
  const observed = observedNodes[0];
  if (!observed) return undefined;
  if (observedNodes.length > 1 &&
    !(observed.type === 'class' && observedNodes.length === 2 && observedNodes[1]!.type === 'pseudo' &&
      observedNodes[1]!.nodes.length === 0 && isSupportedPseudoState(observedNodes[1]!.value.slice(1)))) {
    if (!observedNodes.some((node) =>
      node.type === 'class' || node.type === 'tag' || node.type === 'attribute' || node.type === 'pseudo')) return undefined;
    return { relation, observedResidual: observedNodes.map((node) => node.toString()).join(''), nativeSpecificity: true };
  }
  index += 1;

  if (observed.type === 'class') {
    let observedState: string | undefined;
    const stateNode = nodes[index];
    if (stateNode) {
      if (stateNode.type !== 'pseudo' || stateNode.nodes.length > 0) return undefined;
      const state = stateNode.value.slice(1);
      if (!isSupportedPseudoState(state)) return undefined;
      observedState = state;
      index += 1;
    }
    if (index !== nodes.length) return undefined;
    return {
      relation,
      observedClass: (observed as ClassName).value,
      ...(observedState ? { observedState } : {})
    };
  }

  if (index !== nodes.length) {
    const residualNodes = nodes.slice(index);
    if (residualNodes.length === 0 || !residualNodes.some((node) =>
      node.type === 'class' || node.type === 'tag' || node.type === 'attribute' || node.type === 'pseudo')) return undefined;
    return { relation, observedResidual: residualNodes.map((node) => node.toString()).join(''), nativeSpecificity: true };
  }
  if (observed.type === 'pseudo' && observed.value === ':global' &&
    observed.nodes.length === 1 && observed.nodes[0]!.nodes.length > 0 &&
    observed.nodes[0]!.nodes.every((part) => part.type === 'class')) {
    return { relation, observedResidual: observed.toString(),
      observedResidualClassCount: observed.nodes[0]!.nodes.length };
  }
  if (observed.type === 'attribute') {
    const condition = parseAttributeCondition(observed as Attribute);
    return condition
      ? { relation, observedResidual: observed.toString() }
      : undefined;
  }
  if (observed.type === 'tag' && observed.namespace === undefined) {
    return { relation, observedResidual: ident.encode(observed.value) };
  }
  if (observed.type === 'pseudo' && observed.nodes.length === 0) {
    const state = observed.value.slice(1);
    return isSupportedPseudoState(state)
      ? { relation, observedResidual: `:${state}` }
      : undefined;
  }
  return undefined;
}

function parseRuntimeRelation(
  combinator: string
): 'child' | 'adjacent' | 'general-sibling' | undefined {
  if (combinator === '>') return 'child';
  if (combinator === '+') return 'adjacent';
  if (combinator === '~') return 'general-sibling';
  return undefined;
}

// :lang takes a list of identifiers/strings; :dir takes one identifier. Neither takes selectors.
function validLiteralArguments(pseudo: Pseudo): boolean {
  const language = pseudo.value === ':lang';
  return pseudo.nodes.length > 0 && (language || pseudo.nodes.length === 1) && pseudo.nodes.every(argument => {
    const tokens: number[] = [];
    tokenize(argument.toString(), type => {
      if (type !== tokenTypes.WhiteSpace && type !== tokenTypes.Comment) tokens.push(type);
    });
    return tokens.length === 1 && (tokens[0] === tokenTypes.Ident || (language && tokens[0] === tokenTypes.String));
  });
}

function parseFunctionalState(pseudo: Pseudo): string | undefined {
  const name = pseudo.value.slice(1);
  if (literalArgumentStates.has(name)) return validLiteralArguments(pseudo) ? pseudo.toString().slice(1) : undefined;
  if (nthStates.has(name)) {
    return pseudo.toString().slice(1);
  }
  if (!selectorListStates.has(name)) return undefined;

  const branches: string[] = [];
  for (const selector of pseudo.nodes) {
    if (selector.nodes.length === 0 || !isNativeFunctionalBranch(selector.nodes)) return undefined;
    selector.nodes[0]!.spaces.before = '';
    selector.nodes.at(-1)!.spaces.after = '';
    branches.push(selector.toString());
  }

  const canonicalBranches = [...new Set(branches)].sort();
  return canonicalBranches.length > 0
    ? `${name}(${canonicalBranches.join(',')})`
    : undefined;
}

function isNativeFunctionalBranch(nodes: readonly Node[]): boolean {
  return nodes.every((node) => {
    if (node.type === 'class' || node.type === 'tag' || node.type === 'universal' || node.type === 'combinator') return true;
    if (node.type === 'attribute') return parseAttributeCondition(node as Attribute) !== undefined;
    if (node.type === 'pseudo' && literalArgumentStates.has(node.value.slice(1)) && validLiteralArguments(node)) return true;
    return node.type === 'pseudo' && (!node.nodes || isNativeFunctionalBranch(node.nodes.flatMap((selector) => selector.nodes)));
  });
}

function parseAttributeCondition(node: Attribute): ParsedAttributeCondition | undefined {
  const simple = parseSimpleAttribute(node);
  if (simple) return simple;
  if (node.namespace !== undefined || !node.operator || !['=', '~=', '|=', '^=', '$=', '*='].includes(node.operator) ||
      typeof node.value !== 'string') return undefined;
  const flag = node.raws && 'insensitiveFlag' in node.raws ? node.raws.insensitiveFlag : undefined;
  if (flag !== undefined && (typeof flag !== 'string' || !/^[is]$/i.test(flag))) return undefined;
  return { operator: 'native', selector: node.toString() };
}

function parseSimpleAttribute(attribute: Attribute): ParsedAttributeCondition | undefined {
  if (attribute.insensitive !== undefined || attribute.namespace !== undefined) return undefined;
  if (attribute.operator === undefined && attribute.value === undefined) {
    return { attribute: attribute.attribute, operator: null };
  }
  if (attribute.operator !== '=' || typeof attribute.value !== 'string') return undefined;
  return {
    attribute: attribute.attribute,
    operator: '=',
    value: attribute.value
  };
}

type SourceSpanReader = (node: postcss.Node) => SourceSpan;

function asciiLowercase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

const blockEnd = new Map([
  [tokenTypes.Function, tokenTypes.RightParenthesis], [tokenTypes.LeftParenthesis, tokenTypes.RightParenthesis],
  [tokenTypes.LeftSquareBracket, tokenTypes.RightSquareBracket], [tokenTypes.LeftCurlyBracket, tokenTypes.RightCurlyBracket]
]);

function splitPriority(value: string): Pick<ParsedDeclaration, 'value' | 'important'> {
  const text = ' ' + value; // A leading U+FEFF in a value is not a stylesheet BOM.
  const blocks: number[] = [];
  let end = 0, beforeBang = -1, valueEnd = -1;
  tokenize(text, (type, start, next) => {
    if (type === tokenTypes.WhiteSpace || type === tokenTypes.Comment) return;
    valueEnd = beforeBang >= 0 && type === tokenTypes.Ident && asciiLowercase(ident.decode(text.slice(start, next))) === 'important'
      ? beforeBang : -1;
    beforeBang = blocks.length === 0 && type === tokenTypes.Delim && text[start] === '!' ? end : -1;
    const close = blockEnd.get(type);
    if (close !== undefined) blocks.push(close);
    else if (type === blocks.at(-1)) blocks.pop();
    end = next;
  });
  return { value: text.slice(0, valueEnd >= 0 ? valueEnd : end).replace(/^[ \t\n\f\r]+/, ''), important: valueEnd >= 0 };
}

function declarationValue(declaration: Declaration): Pick<ParsedDeclaration, 'value' | 'important'> {
  // PostCSS may either miss an escaped keyword or split a suffix that is not a priority.
  const suffix = declaration.important ? declaration.raws.important ?? ' !important' : '';
  const text = declaration.value + suffix;
  // Non-ASCII spaces can belong to CSS identifiers and dimension units, even at the edges.
  if (!text.includes('!')) return { value: text.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, ''), important: false };
  const parsed = splitPriority(text);
  if (declaration.raws.value) {
    const authored = splitPriority(declaration.raws.value.raw + suffix);
    // Keep PostCSS's comment normalization unless it changes priority or touches a CSS escape in the value.
    if (authored.important !== parsed.important || authored.value.includes('\\')) return authored;
  }
  return parsed;
}

function toDeclaration(declaration: Declaration, spanOf: SourceSpanReader): ParsedDeclaration {
  // PostCSS stores the first authored underscore in raws.before as a legacy hack.
  // It is a valid identifier start and must reach property-effect lookup.
  const property = declaration.raws.before?.endsWith('_') ? '_' + declaration.prop : declaration.prop;
  return {
    source: spanOf(declaration),
    property: property.startsWith('--') ? property : asciiLowercase(property),
    ...declarationValue(declaration)
  };
}

function unsupportedDiagnostic(id: string, message: string): GssDiagnostic {
  return {
    code: 'GSS1101',
    severity: 'error',
    phase: 'validate',
    message,
    id,
    reason: 'capability-not-registered'
  };
}
