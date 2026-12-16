import { resolveNestedSelector } from '@csstools/selector-resolve-nested';
import postcss, { CssSyntaxError } from 'postcss';
import postcssNesting from 'postcss-nesting';
import PreviousMap from 'postcss/lib/previous-map';
import selectorParser from 'postcss-selector-parser';
import type { ParsedStylesheet } from '../application/css-parser-port.js';
import {
  asciiLowercase,
  importReference,
  mapScopeSelectors,
  resourceIdentifier,
  trimCssWhitespace,
  wholeIdentifier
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
import { parseCss } from './parse-css.js';
import { declarationSource, readDeclaration } from './postcss-declaration.js';
import {
  parseFontFaceResource,
  parseKeyframesRegistration,
  parseLayerNames,
  parsePropertyRegistration,
  type SourceSpanReader
} from './postcss-resource-parser.js';
import {
  collectExternalClassesAndCheckLocal,
  parseRuleBranches
} from './postcss-selector-parser.js';

const wrapperConditionKinds = new Set<ParsedCondition['kind']>([
  'media',
  'supports',
  'container',
  'scope',
  'starting-style'
]);

function isSupportedConditionKind(name: string): name is ParsedCondition['kind'] {
  return wrapperConditionKinds.has(name as ParsedCondition['kind']);
}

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

function syntaxFailure(id: string, range?: GssSourceRange): ParsedStylesheet {
  return {
    rules: [],
    globalRules: [],
    rawAtRules: [],
    declaredLayers: [],
    externalClassNames: [],
    resources: [],
    diagnostics: [
      {
        code: 'GSS1001',
        severity: 'error',
        phase: 'parse',
        message: 'Invalid CSS syntax.',
        id,
        ...(range ? { range } : {})
      }
    ]
  };
}

function syntaxErrorRange(error: CssSyntaxError, source: string): GssSourceRange | undefined {
  const bom = /^[\uFEFF\uFFFE]/.test(source) ? 1 : 0;
  const css = source.slice(bom);
  const input = error.input;
  if (!input || input.source !== css) {
    return undefined;
  }
  const lines = css.split('\n');
  const offset = (line: number | undefined, column: number | undefined): number | undefined => {
    if (
      line === undefined ||
      column === undefined ||
      !Number.isInteger(line) ||
      !Number.isInteger(column) ||
      line < 1 ||
      column < 1
    ) {
      return undefined;
    }
    const text = lines[line - 1];
    if (text === undefined || column > text.length + 1) {
      return undefined;
    }
    const position =
      bom + lines.slice(0, line - 1).reduce((size, part) => size + part.length + 1, 0) + column - 1;
    if (
      /[\uD800-\uDBFF]/.test(source.charAt(position - 1)) &&
      /[\uDC00-\uDFFF]/.test(source.charAt(position))
    ) {
      return undefined;
    }
    return position;
  };
  const start = offset(input.line, input.column);
  if (start === undefined) {
    return undefined;
  }
  const end =
    input.endLine === undefined && input.endColumn === undefined
      ? start
      : offset(input.endLine, input.endColumn);
  return end !== undefined && end >= start ? { start, end } : undefined;
}

function validateInlineSourceMap(source: string): boolean {
  const annotation = new PreviousMap(source, { map: { prev: false } });
  if (!annotation.inline) {
    return false;
  }
  try {
    const map = new PreviousMap(source, {});
    if (!map.text) {
      return false;
    }
    map.consumer();
    return true;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    throw new CssSyntaxError('Invalid inline source map.');
  }
}

function parseAuthoredStylesheet(id: string, source: string): postcss.Root {
  if (!validateInlineSourceMap(source)) {
    return parseCss(source, id);
  }
  const input = new postcss.Input(source, { from: id });
  const consumer = input.map.consumer();
  const originalPositionFor = consumer.originalPositionFor;
  consumer.originalPositionFor = function (...args) {
    try {
      return originalPositionFor.apply(this, args);
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      throw new CssSyntaxError('Invalid inline source map.');
    }
  };
  return parseCss(input);
}

function validateAuthoredSelectors(
  authored: postcss.Root,
  id: string,
  source: string,
  spanOf: SourceSpanReader
): ParsedStylesheet | undefined {
  let selectorFailure: ParsedStylesheet | undefined;
  authored.walkRules((rule) => {
    if (rule.parent?.type === 'atrule' && asciiLowercase(rule.parent.name).endsWith('keyframes')) {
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

/** postcss-nesting leaves @scope in its parent. Only the start selector
 * resolves against that parent. In the limit and body, & means the scope root. */
function normalizeScopes(root: postcss.Root) {
  const scopes: postcss.AtRule[] = [];
  root.walkAtRules('scope', (node) => {
    scopes.push(node);
  });
  for (const scope of scopes) {
    const parent = scope.parent;
    if (parent?.type === 'rule') {
      scope.params = mapScopeSelectors(scope.params, (selector, isStart) => {
        if (!isStart) {
          return selector;
        }
        const start = postcss.rule({ selector, source: scope.source! });
        return resolveNestedSelector(
          selectorParser().astSync(start),
          selectorParser().astSync(parent)
        ).toString();
      });
      // Split around each nested group, preserving the order and original sources.
      const rest = parent.nodes.slice(parent.index(scope) + 1);
      if (rest.length) {
        parent.cloneAfter({ nodes: [] }).append(rest);
      }
      parent.after(scope.remove());
      if (!parent.nodes.length) {
        parent.remove();
      }
    }
    wrapScopeDeclarations(scope);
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

function parseAndNormalizeStylesheet(
  id: string,
  source: string,
  moduleId: string
): ParsedStylesheet {
  const authored = parseAuthoredStylesheet(id, source);
  const originalSpans = new WeakMap<postcss.Source, SourceSpan>();

  authored.walk((node) => {
    // Strip all comments (including license banners) cleanly so they never fail compilation or split nesting.
    if (node.type === 'comment') {
      node.remove();
      return;
    }
    if (node.type === 'atrule') {
      const lower = asciiLowercase(
        node.name.includes('\\') ? (wholeIdentifier(node.name)?.value ?? node.name) : node.name
      );
      if (
        isSupportedConditionKind(lower) ||
        ['layer', 'keyframes', 'property', 'font-face', 'charset', 'namespace', 'import'].includes(
          lower
        )
      ) {
        node.name = lower;
      }
    }
    const origin = node.source;
    if (!origin?.start || !origin.end) {
      throw new Error('Missing authored CSS source span.');
    }
    const inputOffset = origin.input.hasBOM ? 1 : 0;
    originalSpans.set(origin, {
      sourceId: id,
      start: origin.start.offset + inputOffset,
      end: (node.type === 'decl' ? declarationSource(node).end : origin.end.offset) + inputOffset
    });
  });

  const spanOf: SourceSpanReader = (node) => {
    const span = node.source && originalSpans.get(node.source);
    if (!span) {
      throw new Error('Normalized CSS node has no original source span.');
    }
    return span;
  };

  const selectorFailure = validateAuthoredSelectors(authored, id, source, spanOf);
  if (selectorFailure) {
    return selectorFailure;
  }

  // Top-level stray declarations outside any rule or at-rule are CSS syntax errors.
  for (const topNode of authored.nodes) {
    if (topNode.type === 'decl') {
      const { start, end } = spanOf(topNode);
      return syntaxFailure(id, { start, end });
    }
  }

  const root = postcss([postcssNesting()]).process(authored, { from: id }).sync().root;
  normalizeScopes(root);

  const diagnostics: GssDiagnostic[] = [];
  const rules: ParsedStyleRule[] = [];
  const globalRules: ParsedGlobalStyleRule[] = [];
  const rawAtRules: ParsedRawAtRuleBlock[] = [];
  const declaredLayers: string[] = [];
  const externalClassSet = new Set<string>();
  const resources: ParsedGlobalResource[] = [];

  let sourceOrdinal = 0;
  let anonymousLayer = 0;
  const pendingLayerNames: string[] = [];

  const pushRawAtRule = (
    node: postcss.AtRule,
    conditions: readonly ParsedCondition[],
    layer: string | null
  ) => {
    // PostCSS writes a statement's semicolon via its parent, not node.toString().
    const css = node.toString() + (node.nodes ? '' : ';');
    const reference =
      node.name === 'import' && node.parent?.type === 'root' && !node.nodes
        ? importReference(css)
        : undefined;
    const kind =
      node.name === 'property'
        ? 'property'
        : node.name === 'keyframes' || asciiLowercase(node.name).endsWith('-keyframes')
          ? 'keyframes'
          : undefined;
    const name = kind && resourceIdentifier(node.params);
    rawAtRules.push({
      ...(kind && name ? { definition: { kind, name } } : {}),
      source: spanOf(node),
      css,
      ...(reference
        ? { importReference: { ...reference, precedingLayers: pendingLayerNames.splice(0) } }
        : {}),
      conditions,
      layer,
      sourceOrdinal: sourceOrdinal++
    });
  };

  const visitNodes = (
    nodes: readonly postcss.ChildNode[],
    conditions: readonly ParsedCondition[],
    layer: string | null
  ): ParsedStylesheet | undefined => {
    for (const node of nodes) {
      if (node.type === 'comment') {
        continue;
      }

      if (node.type === 'decl') {
        const { start, end } = spanOf(node);
        return syntaxFailure(id, { start, end });
      }

      if (node.type === 'atrule') {
        if (node.name === 'charset' || node.name === 'namespace') {
          continue;
        }
        if (node.name === 'font-face') {
          const fontFace = parseFontFaceResource(node, conditions, layer, spanOf);
          if (fontFace) {
            resources.push(fontFace);
          } else {
            pushRawAtRule(node, conditions, layer);
          }
          continue;
        }
        if (node.name === 'keyframes' || asciiLowercase(node.name).endsWith('-keyframes')) {
          const keyframes =
            node.name === 'keyframes'
              ? parseKeyframesRegistration(node, conditions, layer, spanOf)
              : undefined;
          if (keyframes) {
            resources.push(keyframes);
          } else {
            pushRawAtRule(node, conditions, layer);
          }
          continue;
        }
        if (node.name === 'property') {
          const registration = parsePropertyRegistration(node, conditions, layer, spanOf);
          if (registration) {
            resources.push(registration);
          } else {
            pushRawAtRule(node, conditions, layer);
          }
          continue;
        }
        if (node.name === 'layer' && !node.nodes) {
          const names = parseLayerNames(node.params);
          if (node.parent?.type === 'root') {
            pendingLayerNames.push(...names);
          }
          registerQualifiedLayers(declaredLayers, layer, names);
          continue;
        }
        if (node.name === 'layer' && node.nodes) {
          const names = parseLayerNames(node.params);
          if (trimCssWhitespace(node.params) && names.length !== 1) {
            pushRawAtRule(node, conditions, layer);
            continue;
          }
          // '#' cannot start an authored layer segment. The encoded logical
          // module id contains no dots, so nested layers remain unambiguous.
          const name = names[0] ?? `#${encodeReadableNamePart(moduleId)}-${anonymousLayer++}`;
          const nextLayer = layer === null ? name : `${layer}.${name}`;
          registerQualifiedLayers(declaredLayers, layer, [name]);
          const failure = visitNodes(node.nodes, conditions, nextLayer);
          if (failure) {
            return failure;
          }
          continue;
        }
        if (node.name === 'scope' && node.nodes) {
          const scopeError = validateScopeSelectors(node, externalClassSet, id, source, spanOf);
          if (scopeError) {
            return scopeError;
          }
        }
        if (isSupportedConditionKind(node.name) && node.nodes) {
          const failure = visitNodes(
            node.nodes,
            [...conditions, { kind: node.name, query: node.params }],
            layer
          );
          if (failure) {
            return failure;
          }
          continue;
        }

        pushRawAtRule(node, conditions, layer);
        continue;
      }

      if (node.type !== 'rule') {
        continue;
      }

      const declarations: ParsedDeclaration[] = [];
      for (const child of node.nodes) {
        if (child.type === 'comment') {
          continue;
        }
        if (child.type !== 'decl') {
          continue;
        }
        const declSpan = spanOf(child);
        const rawProp = declarationSource(child).name;
        if (!rawProp && /[()[\]{}!]/.test(child.prop)) {
          return syntaxFailure(id, { start: declSpan.start, end: declSpan.end });
        }
        declarations.push({
          source: declSpan,
          ...readDeclaration(child, 'style')
        });
      }

      const parsedBranches = parseRuleBranches(node, externalClassSet);
      if (!parsedBranches) {
        const { start, end } = spanOf(node);
        return syntaxFailure(id, { start, end });
      }

      const ruleSpan = spanOf(node);
      if (
        parsedBranches.length > 1 &&
        parsedBranches.every(
          (branch): branch is Extract<typeof branch, { kind: 'global' }> =>
            branch.kind === 'global' && !branch.hasLocalClassRefs
        )
      ) {
        globalRules.push({
          source: ruleSpan,
          selector: parsedBranches.map((branch) => branch.selector).join(', '),
          conditions,
          layer,
          declarations,
          sourceOrdinal
        });
      } else {
        for (const branch of parsedBranches) {
          if (branch.kind === 'global') {
            globalRules.push({
              source: ruleSpan,
              selector: branch.selector,
              ...(branch.selectorListGuard ? { selectorListGuard: branch.selectorListGuard } : {}),
              ...(branch.hasLocalClassRefs ? { hasLocalClassRefs: true } : {}),
              conditions,
              layer,
              declarations,
              sourceOrdinal
            });
          } else {
            rules.push({
              ...branch.path,
              conditions,
              layer,
              declarations,
              sourceOrdinal,
              source: ruleSpan
            });
          }
        }
      }
      sourceOrdinal += 1;
    }
    return undefined;
  };

  const earlyFailure = visitNodes(root.nodes, [], null);
  if (earlyFailure) {
    return earlyFailure;
  }

  return {
    rules,
    globalRules,
    rawAtRules,
    declaredLayers,
    externalClassNames: [...externalClassSet],
    resources,
    diagnostics
  };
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
