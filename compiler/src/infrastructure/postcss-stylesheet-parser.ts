import { resolveNestedSelector } from '@csstools/selector-resolve-nested';
import postcss, { CssSyntaxError } from 'postcss';
import postcssNesting from 'postcss-nesting';
import selectorParser from 'postcss-selector-parser';
import type { ParsedStylesheet } from '../application/css-parser-port.js';
import {
  customPropertyIdentifier,
  importReference,
  keyframesName,
  mapScopeSelectors,
  trimCssWhitespace
} from '../domain/css-syntax.js';
import { encodeReadableNamePart } from '../domain/readable-name.js';
import type {
  ParsedCondition,
  ParsedDeclaration,
  ParsedGlobalResource,
  ParsedGlobalStyleRule,
  ParsedRawAtRuleBlock,
  ParsedStyleRule,
  SourceSpan
} from '../domain/parsed-stylesheet.js';
import type { GssDiagnostic, GssSourceRange } from '../public-types.js';
import {
  conditionQuery,
  inStyleRule,
  isKeyframe,
  isKeyframesRule,
  isSupportedConditionKind,
  normalizeAuthoredAtRules
} from './postcss-at-rules.js';
import { declarationSource, readDeclaration } from './postcss-declaration.js';
import { NestedSelectorGuards } from './postcss-nesting-guards.js';
import {
  parseFontFaceResource,
  parseKeyframesRegistration,
  parseLayerNames,
  parsePropertyRegistration,
  type SourceSpanReader
} from './postcss-resource-parser.js';
import {
  parseAuthoredStylesheet,
  syntaxErrorRange,
  syntaxFailure
} from './postcss-syntax-diagnostics.js';
import {
  collectExternalClassesAndCheckLocal,
  parseRuleBranches
} from './postcss-selector-parser.js';

export function parseStylesheet(id: string, source: string, moduleId = id): ParsedStylesheet {
  try {
    return parseAndNormalizeStylesheet(id, source, moduleId);
  } catch (error) {
    if (!(error instanceof CssSyntaxError)) {
      throw error;
    }
    return syntaxFailure(id, syntaxErrorRange(error, source));
  }
}

// The nesting plugin may resolve grandchildren before their skipped parent.
// Make the implicit parent explicit so a later & includes the whole selector.
function makeNestingExplicit(root: selectorParser.Root) {
  for (const branch of root.nodes) {
    if (!branch.first || branch.walkNesting(() => false) === false) {
      continue;
    }
    if (branch.first.type !== 'combinator') {
      branch.prepend(selectorParser.combinator({ value: ' ' }));
    }
    branch.prepend(selectorParser.nesting({ value: '&' }));
  }
}

function prepareAuthoredSelectors(
  authored: postcss.Root,
  id: string,
  source: string,
  spanOf: SourceSpanReader,
  guards: NestedSelectorGuards
): ParsedStylesheet | undefined {
  let selectorFailure: ParsedStylesheet | undefined;
  authored.walkRules((rule) => {
    if (isKeyframe(rule)) {
      return;
    }
    try {
      const selRoot = selectorParser().astSync(rule);
      // Reject unparsed garbage inside selectors such as stray url(...) tokens or trailing invalid operators.
      let malformed = false;
      selRoot.walk((selNode) => {
        if (selNode.type === 'tag' && /[()[\]{}"']/.test(selNode.toString())) {
          malformed = true;
        }
        if (selNode.type === 'pseudo' && selNode.value === ':') {
          malformed = true;
        }
      });
      if (malformed) {
        const { start, end } = spanOf(rule);
        selectorFailure = syntaxFailure(id, { start, end });
        return false;
      }
      guards.record(rule, selRoot);
      if (rule.selector.includes('|') && inStyleRule(rule)) {
        makeNestingExplicit(selRoot);
        rule.selector = selRoot.toString();
      }
    } catch (error) {
      if (!(error instanceof CssSyntaxError) || !syntaxErrorRange(error, source)) {
        throw error;
      }
      const { start, end } = spanOf(rule);
      selectorFailure = syntaxFailure(id, { start, end });
      return false;
    }
  });
  return selectorFailure;
}

// postcss-nesting leaves @scope and selectors containing "|" (including [lang|=en])
// in their parent. Resolve outside in so each child sees its complete parent selector.
function normalizeRemainingNesting(root: postcss.Root) {
  const pending: (postcss.Rule | postcss.AtRule)[] = [];
  root.walk((node) => {
    if (
      (node.type === 'rule' && node.parent?.type === 'rule') ||
      (node.type === 'atrule' && node.name === 'scope')
    ) {
      pending.push(node);
    }
  });
  for (const node of pending) {
    const parent = node.parent;
    if (parent?.type === 'rule') {
      const resolve = (child: postcss.Rule) =>
        resolveNestedSelector(
          selectorParser().astSync(child),
          selectorParser().astSync(parent)
        ).toString();
      if (node.type === 'rule') {
        node.selector = resolve(node);
      } else {
        // In the limit and body, & refers to the scope root.
        node.params = mapScopeSelectors(node.params, (selector, isStart) =>
          isStart ? resolve(postcss.rule({ selector, source: node.source! })) : selector
        );
      }
      const rest = parent.nodes.slice(parent.index(node) + 1);
      if (rest.length) {
        parent.cloneAfter({ nodes: [] }).append(rest);
      }
      parent.after(node.remove());
      if (!parent.nodes.length) {
        parent.remove();
      }
    }
    if (node.type === 'atrule') {
      wrapScopeDeclarations(node);
    }
  }
}

// Group rules inherit the scope root. Nested scopes are visited separately,
// and style rules and resource descriptors have their own declaration context.
function wrapScopeDeclarations(group: postcss.AtRule) {
  let run: postcss.Rule | undefined;
  for (const child of [...(group.nodes ?? [])]) {
    if (child.type !== 'decl') {
      run = undefined;
      if (
        child.type === 'atrule' &&
        child.name !== 'scope' &&
        (child.name === 'layer' || isSupportedConditionKind(child.name))
      ) {
        wrapScopeDeclarations(child);
      }
      continue;
    }
    if (!run) {
      run = postcss.rule({ selector: ':where(:scope)', source: child.source! });
      group.insertBefore(child, run);
    }
    run.append(child.remove());
  }
}

function collectAuthoredSpans(authored: postcss.Root, id: string): SourceSpanReader {
  const originalSpans = new WeakMap<postcss.Source, SourceSpan>();
  authored.walk((node) => {
    // Strip all comments cleanly so they never fail compilation or split nesting.
    if (node.type === 'comment') {
      node.remove();
      return;
    }
    const origin = node.source;
    // PostCSS omits the end of a bare at-keyword before a closing brace or EOF.
    const end =
      origin?.end?.offset ??
      (node.type === 'atrule' && origin?.start
        ? origin.start.offset + 1 + node.name.length
        : undefined);
    if (!origin?.start || end === undefined) {
      throw new Error('Missing authored CSS source span.');
    }
    const inputOffset = origin.input.hasBOM ? 1 : 0;
    originalSpans.set(origin, {
      sourceId: id,
      start: origin.start.offset + inputOffset,
      end: (node.type === 'decl' ? declarationSource(node).end : end) + inputOffset
    });
  });

  return (node) => {
    const span = node.source && originalSpans.get(node.source);
    if (!span) {
      throw new Error('Normalized CSS node has no original source span.');
    }
    return span;
  };
}

type StylesheetWalkState = {
  id: string;
  source: string;
  moduleId: string;
  spanOf: SourceSpanReader;
  guards: NestedSelectorGuards;
  diagnostics: GssDiagnostic[];
  rules: ParsedStyleRule[];
  globalRules: ParsedGlobalStyleRule[];
  rawAtRules: ParsedRawAtRuleBlock[];
  declaredLayers: string[];
  externalClassSet: Set<string>;
  resources: ParsedGlobalResource[];
  sourceOrdinal: number;
  anonymousLayer: number;
  pendingLayerNames: string[];
};

function parseAndNormalizeStylesheet(
  id: string,
  source: string,
  moduleId: string
): ParsedStylesheet {
  const authored = parseAuthoredStylesheet(id, source);
  const spanOf = collectAuthoredSpans(authored, id);
  const guards = new NestedSelectorGuards();

  const failure =
    normalizeAuthoredAtRules(authored, spanOf) ??
    prepareAuthoredSelectors(authored, id, source, spanOf, guards);
  if (failure) {
    return failure;
  }

  // Top-level stray declarations outside any rule or at-rule are CSS syntax errors.
  for (const topNode of authored.nodes) {
    if (topNode.type === 'decl') {
      return syntaxFailure(id, spanOf(topNode));
    }
  }

  const root = postcss([postcssNesting()]).process(authored, { from: id }).sync().root;
  normalizeRemainingNesting(root);

  const state: StylesheetWalkState = {
    id,
    source,
    moduleId,
    spanOf,
    guards,
    diagnostics: [],
    rules: [],
    globalRules: [],
    rawAtRules: [],
    declaredLayers: [],
    externalClassSet: new Set<string>(),
    resources: [],
    sourceOrdinal: 0,
    anonymousLayer: 0,
    pendingLayerNames: []
  };

  const earlyFailure = visitStylesheetNodes(state, root.nodes, [], null);
  if (earlyFailure) {
    return earlyFailure;
  }

  return {
    rules: state.rules,
    globalRules: state.globalRules,
    rawAtRules: state.rawAtRules,
    declaredLayers: state.declaredLayers,
    externalClassNames: [...state.externalClassSet],
    resources: state.resources,
    diagnostics: state.diagnostics
  };
}

function rawAtRuleDefinition(node: postcss.AtRule): ParsedRawAtRuleBlock['definition'] {
  // PostCSS can move a trailing escaped space out of the name into `between`.
  const { afterName = '', params, between = '' } = node.raws;
  const prelude = afterName + (params?.raw ?? node.params) + between;
  if (node.name === 'property') {
    const name = customPropertyIdentifier(prelude);
    return name ? { kind: 'property', name } : undefined;
  }
  if (isKeyframesRule(node.name)) {
    const name = keyframesName(prelude);
    return name !== undefined ? { kind: 'keyframes', name } : undefined;
  }
  return undefined;
}

function pushRawAtRule(
  state: StylesheetWalkState,
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null,
  definition = rawAtRuleDefinition(node)
): void {
  // PostCSS writes a statement's semicolon via its parent, not node.toString().
  const css = node.toString() + (node.nodes ? '' : ';');
  const reference =
    node.name === 'import' && node.parent?.type === 'root' && !node.nodes
      ? importReference(css)
      : undefined;
  state.rawAtRules.push({
    ...(definition ? { definition } : {}),
    source: state.spanOf(node),
    css,
    ...(reference
      ? { importReference: { ...reference, precedingLayers: state.pendingLayerNames.splice(0) } }
      : {}),
    conditions,
    layer,
    sourceOrdinal: state.sourceOrdinal++
  });
}

function parseGlobalResourceAtRule(
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null,
  spanOf: SourceSpanReader
): ParsedGlobalResource | ParsedRawAtRuleBlock['definition'] {
  if (node.name === 'font-face') {
    return parseFontFaceResource(node, conditions.length === 0 && layer === null, spanOf);
  }
  if (node.name === 'keyframes') {
    return parseKeyframesRegistration(node, conditions, layer, spanOf);
  }
  if (node.name === 'property') {
    return parsePropertyRegistration(node, conditions, layer, spanOf);
  }
  return undefined;
}

function visitAtRuleNode(
  state: StylesheetWalkState,
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null
): ParsedStylesheet | undefined {
  if (node.name === 'charset') {
    return undefined;
  }
  if (node.name === 'font-face' || node.name === 'property' || isKeyframesRule(node.name)) {
    const resource = parseGlobalResourceAtRule(node, conditions, layer, state.spanOf);
    if (resource && 'source' in resource) {
      state.resources.push(resource);
    } else {
      pushRawAtRule(state, node, conditions, layer, resource);
    }
    return undefined;
  }
  if (node.name === 'layer') {
    return visitLayerAtRule(state, node, conditions, layer);
  }
  if (node.name === 'scope' && node.nodes) {
    const scopeError = validateScopeSelectors(
      node,
      state.externalClassSet,
      state.id,
      state.source,
      state.spanOf
    );
    if (scopeError) {
      return scopeError;
    }
  }
  if (isSupportedConditionKind(node.name) && node.nodes) {
    return visitStylesheetNodes(
      state,
      node.nodes,
      [...conditions, { kind: node.name, query: conditionQuery(node) }],
      layer
    );
  }
  pushRawAtRule(state, node, conditions, layer);
  return undefined;
}

function visitLayerAtRule(
  state: StylesheetWalkState,
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null
): ParsedStylesheet | undefined {
  const names = parseLayerNames(node.params);
  if (!node.nodes) {
    if (node.parent?.type === 'root') {
      state.pendingLayerNames.push(...names);
    }
    registerQualifiedLayers(state.declaredLayers, layer, names);
    return undefined;
  }
  if (trimCssWhitespace(node.params) && names.length !== 1) {
    pushRawAtRule(state, node, conditions, layer);
    return undefined;
  }
  // '#' cannot start an authored layer segment; encoded module id contains no dots.
  const name = names[0] ?? `#${encodeReadableNamePart(state.moduleId)}-${state.anonymousLayer++}`;
  const nextLayer = layer === null ? name : `${layer}.${name}`;
  registerQualifiedLayers(state.declaredLayers, layer, [name]);
  return visitStylesheetNodes(state, node.nodes, conditions, nextLayer);
}

function visitStylesheetNodes(
  state: StylesheetWalkState,
  nodes: readonly postcss.ChildNode[],
  conditions: readonly ParsedCondition[],
  layer: string | null
): ParsedStylesheet | undefined {
  for (const node of nodes) {
    if (node.type === 'comment') {
      continue;
    }
    if (node.type === 'decl') {
      return syntaxFailure(state.id, state.spanOf(node));
    }
    if (node.type === 'atrule') {
      const failure = visitAtRuleNode(state, node, conditions, layer);
      if (failure) {
        return failure;
      }
      continue;
    }
    if (node.type === 'rule') {
      const failure = visitRuleNode(state, node, conditions, layer);
      if (failure) {
        return failure;
      }
    }
    state.sourceOrdinal += 1;
  }
  return undefined;
}

function visitRuleNode(
  state: StylesheetWalkState,
  node: postcss.Rule,
  conditions: readonly ParsedCondition[],
  layer: string | null
): ParsedStylesheet | undefined {
  const declarations: ParsedDeclaration[] = [];
  for (const child of node.nodes) {
    if (child.type !== 'decl') {
      continue;
    }
    const declSpan = state.spanOf(child);
    const rawProp = declarationSource(child).name;
    if (!rawProp && /[()[\]{}!]/.test(child.prop)) {
      return syntaxFailure(state.id, { start: declSpan.start, end: declSpan.end });
    }
    declarations.push({
      source: declSpan,
      ...readDeclaration(child, 'style')
    });
  }

  const ancestorGuard = state.guards.forRule(node, conditions);
  const parsedBranches = parseRuleBranches(node, state.externalClassSet, ancestorGuard);
  if (!parsedBranches) {
    return syntaxFailure(state.id, state.spanOf(node));
  }

  const ruleSpan = state.spanOf(node);
  if (
    parsedBranches.length > 1 &&
    parsedBranches.every(
      (branch): branch is Extract<typeof branch, { kind: 'global' }> =>
        branch.kind === 'global' && !branch.hasLocalClassRefs
    )
  ) {
    state.globalRules.push({
      source: ruleSpan,
      selector: parsedBranches.map((branch) => branch.selector).join(', '),
      ...(ancestorGuard ? { selectorListGuard: ancestorGuard } : {}),
      conditions,
      layer,
      declarations,
      sourceOrdinal: state.sourceOrdinal
    });
    return undefined;
  }
  for (const branch of parsedBranches) {
    if (branch.kind === 'global') {
      state.globalRules.push({
        source: ruleSpan,
        selector: branch.selector,
        ...(branch.selectorListGuard ? { selectorListGuard: branch.selectorListGuard } : {}),
        ...(branch.hasLocalClassRefs ? { hasLocalClassRefs: true } : {}),
        ...(branch.nativeSubject ? { nativeSubject: branch.nativeSubject } : {}),
        conditions,
        layer,
        declarations,
        sourceOrdinal: state.sourceOrdinal
      });
    } else {
      state.rules.push({
        ...branch.path,
        conditions,
        layer,
        declarations,
        sourceOrdinal: state.sourceOrdinal,
        source: ruleSpan
      });
    }
  }
  return undefined;
}

function validateScopeSelectors(
  node: postcss.AtRule,
  externalClassSet: Set<string>,
  id: string,
  source: string,
  spanOf: (node: postcss.Node) => GssSourceRange
): ParsedStylesheet | undefined {
  // Selector offsets are relative to each list, so report the enclosing at-rule.
  try {
    mapScopeSelectors(node.params, (selector) => {
      const input = postcss.rule({ selector, source: node.source! });
      const parsed = selectorParser().astSync(input);
      for (const branch of parsed.nodes) {
        collectExternalClassesAndCheckLocal(branch, externalClassSet);
      }
      return selector;
    });
    return undefined;
  } catch (error) {
    if (!(error instanceof CssSyntaxError) || !syntaxErrorRange(error, source)) {
      throw error;
    }
    return syntaxFailure(id, spanOf(node));
  }
}

function registerQualifiedLayers(
  declaredLayers: string[],
  parentLayer: string | null,
  names: readonly string[]
): void {
  for (const item of names) {
    const qualified = parentLayer === null ? item : `${parentLayer}.${item}`;
    if (!declaredLayers.includes(qualified)) {
      declaredLayers.push(qualified);
    }
  }
}
