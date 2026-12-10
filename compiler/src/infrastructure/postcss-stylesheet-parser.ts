import { selectorSpecificity } from '@csstools/selector-specificity';
import postcss, { CssSyntaxError } from 'postcss';
import postcssNesting from 'postcss-nesting';
import PreviousMap from 'postcss/lib/previous-map';
import selectorParser, {
  type Attribute,
  type ClassName,
  type Combinator,
  type Node,
  type Pseudo
} from 'postcss-selector-parser';
import type { ParsedStylesheet } from '../application/css-parser-port.js';
import {
  asciiLowercase,
  cssToken,
  cssTokens,
  serializeIdentifier,
  trimCssWhitespace,
  wholeIdentifier
} from '../domain/css-syntax.js';
import type {
  ParsedAttributeCondition,
  ParsedCondition,
  ParsedDeclaration,
  ParsedFontFaceResource,
  ParsedGlobalResource,
  ParsedGlobalStyleRule,
  ParsedHasCondition,
  ParsedHasGroup,
  ParsedKeyframesRegistration,
  ParsedPropertyRegistration,
  ParsedRawAtRuleBlock,
  ParsedSelectorNode,
  ParsedStyleRule,
  SelectorRelation,
  SourceSpan
} from '../domain/parsed-stylesheet.js';
import { isPureOwnershipRule } from '../domain/rule-classification.js';
import type { GssDiagnostic, GssSourceRange } from '../public-types.js';
import { parseCss } from './parse-css.js';
import { declarationSource, readDeclaration } from './postcss-declaration.js';

type SourceSpanReader = (node: postcss.Node) => SourceSpan;

const legacySingleColonPseudoElements = new Set([
  'before',
  'after',
  'first-line',
  'first-letter'
]);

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

export function parseStylesheet(id: string, source: string): ParsedStylesheet {
  try {
    return parseAndNormalizeStylesheet(id, source);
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
  if (!input || input.source !== css) return undefined;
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
    if (text === undefined || column > text.length + 1) return undefined;
    const position =
      bom +
      lines.slice(0, line - 1).reduce((size, part) => size + part.length + 1, 0) +
      column -
      1;
    if (
      /[\uD800-\uDBFF]/.test(source.charAt(position - 1)) &&
      /[\uDC00-\uDFFF]/.test(source.charAt(position))
    ) {
      return undefined;
    }
    return position;
  };
  const start = offset(input.line, input.column);
  if (start === undefined) return undefined;
  const end =
    input.endLine === undefined && input.endColumn === undefined
      ? start
      : offset(input.endLine, input.endColumn);
  return end !== undefined && end >= start ? { start, end } : undefined;
}

function validateInlineSourceMap(source: string): boolean {
  const annotation = new PreviousMap(source, { map: { prev: false } });
  if (!annotation.inline) return false;
  try {
    const map = new PreviousMap(source, {});
    if (!map.text) return false;
    map.consumer();
    return true;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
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
      if (!(error instanceof Error)) throw error;
      throw new CssSyntaxError('Invalid inline source map.');
    }
  };
  return parseCss(input);
}

function parseAndNormalizeStylesheet(id: string, source: string): ParsedStylesheet {
  const authored = parseAuthoredStylesheet(id, source);
  const originalSpans = new WeakMap<postcss.Source, SourceSpan>();

  authored.walk((node) => {
    // Strip all comments (including license banners) cleanly so they never fail compilation or split nesting.
    if (node.type === 'comment') {
      node.remove();
      return;
    }
    if (node.type === 'atrule') {
      const lower = asciiLowercase(node.name);
      if (
        isSupportedConditionKind(lower) ||
        ['layer', 'keyframes', 'property', 'font-face', 'charset', 'namespace'].includes(lower)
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
      end:
        (node.type === 'decl' ? declarationSource(node).end : origin.end.offset) + inputOffset
    });
  });

  const spanOf: SourceSpanReader = (node) => {
    const span = node.source && originalSpans.get(node.source);
    if (!span) {
      throw new Error('Normalized CSS node has no original source span.');
    }
    return span;
  };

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
  if (selectorFailure) return selectorFailure;

  // Top-level stray declarations outside any rule or at-rule are CSS syntax errors.
  for (const topNode of authored.nodes) {
    if (topNode.type === 'decl') {
      const { start, end } = spanOf(topNode);
      return syntaxFailure(id, { start, end });
    }
  }

  const root = postcss([postcssNesting()]).process(authored, { from: id }).sync().root;

  const diagnostics: GssDiagnostic[] = [];
  const rules: ParsedStyleRule[] = [];
  const globalRules: ParsedGlobalStyleRule[] = [];
  const rawAtRules: ParsedRawAtRuleBlock[] = [];
  const declaredLayers: string[] = [];
  const externalClassSet = new Set<string>();
  const resources: ParsedGlobalResource[] = [];

  let sourceOrdinal = 0;

  const visitNodes = (
    nodes: readonly postcss.ChildNode[],
    conditions: readonly ParsedCondition[],
    layer: string | null
  ): ParsedStylesheet | undefined => {
    for (const node of nodes) {
      if (node.type === 'comment') continue;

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
            rawAtRules.push({
              source: spanOf(node),
              css: node.toString(),
              conditions,
              layer,
              sourceOrdinal: sourceOrdinal++
            });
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
            rawAtRules.push({
              source: spanOf(node),
              css: node.toString(),
              conditions,
              layer,
              sourceOrdinal: sourceOrdinal++
            });
          }
          continue;
        }
        if (node.name === 'property') {
          const registration = parsePropertyRegistration(node, conditions, layer, spanOf);
          if (registration) {
            resources.push(registration);
          } else {
            rawAtRules.push({
              source: spanOf(node),
              css: node.toString(),
              conditions,
              layer,
              sourceOrdinal: sourceOrdinal++
            });
          }
          continue;
        }
        if (node.name === 'layer') {
          // Support `@layer reset, base, utilities;` order declaration statements!
          if (!node.nodes) {
            const names = node.params
              .split(',')
              .map((part) => trimCssWhitespace(part))
              .filter((part) => part.length > 0 && isNamedLayer(part));
            for (const item of names) {
              const qualified = layer === null ? item : `${layer}.${item}`;
              if (!declaredLayers.includes(qualified)) {
                declaredLayers.push(qualified);
              }
            }
            continue;
          }
          const param = trimCssWhitespace(node.params);
          if (param && isNamedLayer(param)) {
            const nextLayer = layer === null ? param : `${layer}.${param}`;
            if (!declaredLayers.includes(nextLayer)) {
              declaredLayers.push(nextLayer);
            }
            const failure = visitNodes(node.nodes, conditions, nextLayer);
            if (failure) return failure;
            continue;
          }
          if (!param) {
            // Anonymous `@layer { ... }` preserved cleanly as raw global block.
            rawAtRules.push({
              source: spanOf(node),
              css: node.toString(),
              conditions,
              layer,
              sourceOrdinal: sourceOrdinal++
            });
            continue;
          }
        }
        if (isSupportedConditionKind(node.name) && node.nodes) {
          const failure = visitNodes(
            node.nodes,
            [...conditions, { kind: node.name, query: node.params }],
            layer
          );
          if (failure) return failure;
          continue;
        }

        // Any other valid CSS at-rule (`@page`, `@counter-style`, `@font-palette-values`, etc.) passes through cleanly!
        rawAtRules.push({
          source: spanOf(node),
          css: node.toString(),
          conditions,
          layer,
          sourceOrdinal: sourceOrdinal++
        });
        continue;
      }

      if (node.type !== 'rule') continue;

      const declarations: ParsedDeclaration[] = [];
      for (const child of node.nodes) {
        if (child.type === 'comment') continue;
        if (child.type !== 'decl') continue;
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
  if (earlyFailure) return earlyFailure;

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

function resourceDeclarations(
  nodes: readonly postcss.ChildNode[],
  spanOf: SourceSpanReader,
  context: 'style' | 'descriptor'
): ParsedDeclaration[] | undefined {
  const declarations: ParsedDeclaration[] = [];
  for (const child of nodes) {
    if (child.type === 'comment') continue;
    if (child.type !== 'decl') return undefined;
    const declaration = { source: spanOf(child), ...readDeclaration(child, context) };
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
  if (conditions.length > 0 || layer !== null || node.params || !node.nodes) {
    return undefined;
  }
  const declarations = resourceDeclarations(node.nodes, spanOf, 'descriptor');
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
  const name = node.params;
  const literalName =
    /^[-_A-Za-z][-_A-Za-z0-9]*$/.test(name) || wholeIdentifier(name)?.value === name;
  if (
    !literalName ||
    !node.nodes ||
    ['none', 'default', 'initial', 'inherit', 'unset', 'revert', 'revert-layer'].includes(
      asciiLowercase(name)
    )
  ) {
    return undefined;
  }

  const frames: ParsedKeyframesRegistration['frames'][number][] = [];
  for (const child of node.nodes) {
    if (child.type === 'comment') continue;
    if (child.type !== 'rule') return undefined;
    const selector = asciiLowercase(trimCssWhitespace(child.selector));
    if (!isKeyframeSelector(selector)) return undefined;
    const declarations = resourceDeclarations(child.nodes, spanOf, 'style');
    if (!declarations) return undefined;
    frames.push({ selector, declarations, source: spanOf(child) });
  }
  return { kind: 'keyframes', name, conditions, layer, frames, source: spanOf(node) };
}

function isKeyframeSelector(selector: string): boolean {
  return selector.split(',').every((part) => {
    const value = trimCssWhitespace(part);
    if (value === 'from' || value === 'to') return true;
    const tokens = cssTokens(value);
    const percentage = Number(value.slice(0, -1));
    return (
      tokens.length === 1 &&
      tokens[0]!.type === cssToken.Percentage &&
      percentage >= 0 &&
      percentage <= 100
    );
  });
}

function parsePropertyRegistration(
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null,
  spanOf: SourceSpanReader
): ParsedPropertyRegistration | undefined {
  const name = node.params;
  if (
    conditions.length > 0 ||
    layer !== null ||
    !name.startsWith('--') ||
    name.length === 2 ||
    wholeIdentifier(name)?.value !== name ||
    !node.nodes
  ) {
    return undefined;
  }

  const declarations = resourceDeclarations(node.nodes, spanOf, 'descriptor');
  if (!declarations) return undefined;
  const descriptorNames = declarations.map(({ property }) => property);
  if (
    new Set(descriptorNames).size !== descriptorNames.length ||
    !descriptorNames.includes('syntax') ||
    !descriptorNames.includes('inherits')
  ) {
    return undefined;
  }
  return { kind: 'property', name, declarations, source: spanOf(node) };
}

function isNamedLayer(value: string): boolean {
  return /^[-_A-Za-z][-_A-Za-z0-9]*(?:\.[-_A-Za-z][-_A-Za-z0-9]*)*$/.test(value);
}

type ParsedSelectorPath = Pick<
  ParsedStyleRule,
  | 'nodes'
  | 'relations'
  | 'externalTarget'
  | 'externalCondition'
  | 'functionalStrength'
  | 'hasExplicitGlobal'
>;

type ParsedRuleBranch =
  | {
      kind: 'scoped';
      path: ParsedSelectorPath & Pick<ParsedStyleRule, 'selector' | 'selectorListGuard'>;
    }
  | {
      kind: 'global';
      selector: string;
      selectorListGuard?: string;
      hasLocalClassRefs?: true;
    };

const selectorListStates = new Set(['not', 'is', 'where']);

/** Distribute `:is(.a, .b) .title` generated by CSS nesting on selector lists into flat branches `.a .title`, `.b .title`. */
function distributeLeadingLocalIs(branch: selectorParser.Selector): selectorParser.Selector[] {
  const first = branch.nodes[0];
  if (
    first?.type === 'pseudo' &&
    first.value === ':is' &&
    first.nodes.length > 0 &&
    (branch.nodes.length === 1 || branch.nodes[1]?.type === 'combinator') &&
    first.nodes.every(
      (inner) =>
        inner.nodes.length > 0 &&
        inner.nodes.every((n) => n.type === 'class' || n.type === 'combinator')
    )
  ) {
    const rest = branch.nodes.slice(1);
    return first.nodes.flatMap((inner) => {
      const clone = selectorParser.selector({ value: '' });
      for (const n of inner.nodes) clone.append(n.clone());
      for (const n of rest) clone.append(n.clone());
      return distributeLeadingLocalIs(clone);
    });
  }
  return [branch];
}

function collectExternalClassesAndCheckLocal(
  root: selectorParser.Selector,
  externalClasses: Set<string>
): { hasLocalClass: boolean; hasExplicitGlobal: boolean } {
  let hasLocalClass = false;
  let hasExplicitGlobal = false;

  const visit = (nodes: readonly Node[], insideGlobal: boolean): void => {
    for (const node of nodes) {
      if (node.type === 'class') {
        if (insideGlobal) {
          externalClasses.add(node.value);
        } else {
          hasLocalClass = true;
        }
        continue;
      }
      if (node.type === 'pseudo') {
        const isGlobal = node.value === ':global';
        if (isGlobal) hasExplicitGlobal = true;
        if (node.nodes) {
          for (const sub of node.nodes) {
            visit(sub.nodes, insideGlobal || isGlobal);
          }
        }
      }
    }
  };

  visit(root.nodes, false);
  return { hasLocalClass, hasExplicitGlobal };
}

function unwrapGlobalNodes(branch: selectorParser.Selector): string {
  const clone = branch.clone();
  const globals: Pseudo[] = [];
  clone.walkPseudos((pseudo) => {
    if (pseudo.value === ':global' && pseudo.nodes.length === 1) {
      globals.push(pseudo);
    }
  });
  for (const pseudo of globals.reverse()) {
    pseudo.replaceWith(...[...pseudo.nodes[0]!.nodes]);
  }
  if (clone.first) {
    clone.first.spaces.before = '';
  }
  return trimCssWhitespace(clone.toString());
}

function parseRuleBranches(
  rule: postcss.Rule,
  externalClasses: Set<string>
): readonly ParsedRuleBranch[] | undefined {
  const root = selectorParser().astSync(rule);

  root.walkPseudos((pseudo) => {
    const lower = asciiLowercase(pseudo.value);
    if (lower.startsWith('::')) {
      pseudo.value = lower;
    } else if (lower.startsWith(':') && legacySingleColonPseudoElements.has(lower.slice(1)) && pseudo.nodes.length === 0) {
      // Normalize CSS2 single-colon `:before` / `:after` to `::before` / `::after`.
      pseudo.value = `:${lower}`;
    } else if (lower.startsWith(':')) {
      pseudo.value = lower;
    }
  });

  const selectorListGuard = nativeListGuard(root);
  const expandedBranches = root.nodes.flatMap(distributeLeadingLocalIs);
  const results: ParsedRuleBranch[] = [];

  for (const branch of expandedBranches) {
    const { hasLocalClass, hasExplicitGlobal } = collectExternalClassesAndCheckLocal(
      branch,
      externalClasses
    );

    // Pure global CSS rule (e.g. `body { margin: 0 }`, `*, *::before { box-sizing: border-box }`, `:global(.btn) {}`).
    if (!hasLocalClass) {
      results.push({
        kind: 'global',
        selector: unwrapGlobalNodes(branch),
        ...(selectorListGuard ? { selectorListGuard } : {})
      });
      continue;
    }

    const path = parseScopedClassPath(branch.nodes);
    if (path) {
      const functionalStrength = hasExplicitGlobal
        ? path.functionalStrength
        : localFunctionalStrength(branch, path);
      results.push({
        kind: 'scoped',
        path: {
          ...path,
          selector: trimCssWhitespace(branch.toString()),
          ...(selectorListGuard ? { selectorListGuard } : {}),
          ...(hasExplicitGlobal ? { hasExplicitGlobal: true } : {}),
          ...(functionalStrength ? { functionalStrength } : {})
        }
      });
      continue;
    }

    // Fallback for valid CSS selectors that reference local classes inside non-standard compound shapes
    // (e.g. `body:has(.modalOpen)` or `.card > div > .title` with intermediate tag-only segments):
    // emit as a scoped global-subject rule whose local `.class` tokens are rewritten to scope markers!
    results.push({
      kind: 'global',
      selector: trimCssWhitespace(branch.toString()),
      hasLocalClassRefs: true,
      ...(selectorListGuard ? { selectorListGuard } : {})
    });
  }

  return results.length > 0 ? results : undefined;
}

function nativeListGuard(root: selectorParser.Root): string | undefined {
  const trailingComma = 'trailingComma' in root && root.trailingComma === true;
  if (!trailingComma && root.nodes.length < 2) return undefined;
  const guards = new Set<string>();
  const plainClass = (node: Node) =>
    node.type === 'class' && /^[ \t\n\r\f]*\.[A-Za-z_][\w-]*[ \t\n\r\f]*$/.test(node.toString());

  for (const branch of root.nodes) {
    const native = branch.clone();
    const globals: Pseudo[] = [];
    native.walkPseudos((node) => {
      if (node.value === ':global' && node.nodes.length === 1) globals.push(node);
    });
    for (const node of globals.reverse()) {
      node.replaceWith(...[...node.nodes[0]!.nodes]);
    }
    if (native.nodes.every((node) => node.type === 'combinator' || plainClass(node))) {
      continue;
    }
    native.walkClasses((node) => {
      if (plainClass(node)) node.value = 'g';
    });
    if (native.first) {
      native.first.spaces.before = '';
    }
    guards.add(`, :not(*) ${native}`);
  }
  const combined = [...guards].join('') + (trailingComma ? ',' : '');
  return combined || undefined;
}

function localFunctionalStrength(
  branch: selectorParser.Selector,
  path: ParsedSelectorPath
): string | undefined {
  if (
    path.externalTarget ||
    path.externalCondition ||
    path.nodes.some((n) => n.pseudoElement || n.tagPrefix) ||
    !path.nodes.some((n) => n.hasConditions.length > 0 || n.states.some((s) => s.includes('(')))
  ) {
    return undefined;
  }
  const { a, b, c } = selectorSpecificity(branch);
  return `${a},${b},${c}`;
}

type RawCompound = {
  nodes: Node[];
  combinatorAfter: SelectorRelation | null;
};

function splitTopLevelCompounds(nodes: readonly Node[]): RawCompound[] | undefined {
  const compounds: RawCompound[] = [];
  let current: Node[] = [];

  for (const node of nodes) {
    if (node.type === 'combinator') {
      if (current.length === 0) return undefined;
      const raw = trimCssWhitespace((node as Combinator).value);
      if (!['', '>', '+', '~'].includes(raw)) return undefined;
      const relation: SelectorRelation =
        raw === '>'
          ? 'child'
          : raw === '+'
            ? 'adjacent'
            : raw === '~'
              ? 'general-sibling'
              : 'descendant';
      compounds.push({ nodes: current, combinatorAfter: relation });
      current = [];
    } else {
      current.push(node);
    }
  }

  if (current.length === 0) return undefined;
  compounds.push({ nodes: current, combinatorAfter: null });
  return compounds;
}

function hasTopLevelLocalClass(compound: readonly Node[]): boolean {
  return compound.some((node) => node.type === 'class');
}

function serializeUnwrappedTail(compounds: readonly RawCompound[]): string {
  const container = selectorParser.selector({ value: '' });
  for (const [idx, comp] of compounds.entries()) {
    for (const n of comp.nodes) {
      if (n.type !== 'selector') container.append(n.clone());
    }
    if (idx < compounds.length - 1 && comp.combinatorAfter) {
      const symbol =
        comp.combinatorAfter === 'child'
          ? ' > '
          : comp.combinatorAfter === 'adjacent'
            ? ' + '
            : comp.combinatorAfter === 'general-sibling'
              ? ' ~ '
              : ' ';
      container.append(selectorParser.combinator({ value: symbol }));
    }
  }
  return unwrapGlobalNodes(container);
}

function parseScopedClassPath(nodes: readonly Node[]): ParsedSelectorPath | undefined {
  const compounds = splitTopLevelCompounds(nodes);
  if (!compounds || compounds.length === 0) return undefined;

  // Locate the last compound segment that owns a top-level local `.class`.
  let lastLocalIdx = -1;
  for (let i = compounds.length - 1; i >= 0; i -= 1) {
    if (hasTopLevelLocalClass(compounds[i]!.nodes)) {
      lastLocalIdx = i;
      break;
    }
  }
  if (lastLocalIdx < 0) return undefined;

  // All segments from 0..lastLocalIdx must own a local `.class`; if an intermediate
  // pure-tag segment exists (e.g. `.card > div > .title`), return undefined so the
  // caller routes it to the lossless global-subject local-marker rewriter.
  for (let i = 0; i <= lastLocalIdx; i += 1) {
    if (!hasTopLevelLocalClass(compounds[i]!.nodes)) {
      return undefined;
    }
  }

  let externalTarget: ParsedStyleRule['externalTarget'];
  if (lastLocalIdx < compounds.length - 1) {
    const relation = compounds[lastLocalIdx]!.combinatorAfter!;
    const tailCompounds = compounds.slice(lastLocalIdx + 1);
    // Tail segments have no top-level local classes; if they hide a local class inside `:has(.local)`,
    // route to lossless local-marker rewriter so `.local` still gets its scope marker!
    for (const tail of tailCompounds) {
      const tempSel = selectorParser.selector({ value: '' });
      for (const n of tail.nodes) {
        if (n.type !== 'selector') tempSel.append(n.clone());
      }
      if (collectExternalClassesAndCheckLocal(tempSel, new Set()).hasLocalClass) {
        return undefined;
      }
    }
    externalTarget = {
      relation,
      selector: serializeUnwrappedTail(tailCompounds)
    };
  }

  const parsedNodes: ParsedSelectorNode[] = [];
  const relations: SelectorRelation[] = [];
  let terminalExternalClassOnlyCondition: string | undefined;
  let terminalExternalClassCount = 0;

  for (let i = 0; i <= lastLocalIdx; i += 1) {
    const comp = compounds[i]!;
    const isTerminalOwned = i === lastLocalIdx && !externalTarget;
    let primaryName: string | undefined;
    let tagPrefix = '';
    const states: string[] = [];
    const attributes: ParsedAttributeCondition[] = [];
    const hasConditions: ParsedHasGroup[] = [];
    const externalQualifiers: string[] = [];
    let pseudoElement: string | null = null;

    for (const part of comp.nodes) {
      if (part.type === 'tag' || part.type === 'id' || part.type === 'universal') {
        tagPrefix += part.toString();
        continue;
      }
      if (part.type === 'class') {
        const clsName = (part as ClassName).value;
        if (primaryName === undefined) {
          primaryName = clsName;
        } else {
          states.push(`is(.${serializeIdentifier(clsName)})`);
        }
        continue;
      }
      if (part.type === 'attribute') {
        attributes.push(parseAttributeCondition(part as Attribute));
        continue;
      }
      if (part.type === 'pseudo') {
        if (part.value.startsWith('::')) {
          if (pseudoElement !== null) return undefined;
          pseudoElement = part.toString().slice(2);
          continue;
        }
        if (part.value === ':global') {
          if (part.nodes.length !== 1 || part.nodes[0]!.nodes.length === 0) return undefined;
          const inner = part.nodes[0]!;
          const innerStr = inner.toString();
          const allClasses = inner.nodes.every((n) => n.type === 'class');
          if (isTerminalOwned && allClasses && comp.nodes.at(-1) === part && !tagPrefix) {
            terminalExternalClassOnlyCondition =
              (terminalExternalClassOnlyCondition ?? '') + innerStr;
            terminalExternalClassCount += inner.nodes.length;
          } else {
            externalQualifiers.push(innerStr);
          }
          continue;
        }
        if (part.value === ':has') {
          const parsedObs = parseHasConditions(part as Pseudo);
          if (!parsedObs) return undefined;
          hasConditions.push({ alternatives: parsedObs });
          continue;
        }
        if (part.nodes.length === 0) {
          states.push(part.value.slice(1));
          continue;
        }
        states.push(parseFunctionalState(part as Pseudo));
        continue;
      }
      return undefined;
    }

    if (primaryName === undefined) return undefined;

    const shouldSortStates = !externalTarget && !terminalExternalClassOnlyCondition && !tagPrefix && externalQualifiers.length === 0;
    parsedNodes.push({
      name: primaryName,
      ...(tagPrefix ? { tagPrefix } : {}),
      ...(externalQualifiers.length > 0 ? { externalQualifiers } : {}),
      states: shouldSortStates ? [...states].sort() : states,
      attributes,
      hasConditions,
      pseudoElement
    });

    if (i < lastLocalIdx) {
      relations.push(comp.combinatorAfter!);
    }
  }

  const baseResult: ParsedSelectorPath = {
    nodes: parsedNodes,
    relations,
    ...(externalTarget ? { externalTarget } : {}),
    ...(terminalExternalClassOnlyCondition
      ? { externalCondition: terminalExternalClassOnlyCondition }
      : {})
  };

  if (
    terminalExternalClassOnlyCondition &&
    isPureOwnershipRule(baseResult) &&
    parsedNodes.every((n) => !n.tagPrefix && !n.externalQualifiers?.length)
  ) {
    return {
      ...baseResult,
      functionalStrength: `0,${parsedNodes.length + terminalExternalClassCount},0`
    };
  }

  return baseResult;
}

function parseHasConditions(pseudo: Pseudo): readonly ParsedHasCondition[] | undefined {
  const conditions: ParsedHasCondition[] = [];
  for (const selector of pseudo.nodes) {
    const condition = parseHasSelector(selector.nodes);
    if (!condition) return undefined;
    conditions.push(condition);
  }
  return conditions.length > 0 ? conditions : undefined;
}

function parseHasSelector(nodes: readonly Node[]): ParsedHasCondition | undefined {
  let index = 0;
  let relation: ParsedHasCondition['relation'] = 'descendant';
  if (nodes[index]?.type === 'combinator') {
    const raw = trimCssWhitespace((nodes[index] as Combinator).value);
    if (raw === '>') relation = 'child';
    else if (raw === '+') relation = 'adjacent';
    else if (raw === '~') relation = 'general-sibling';
    else if (raw !== '') return undefined;
    index += 1;
  }

  const observedNodes = nodes.slice(index);
  const observed = observedNodes[0];
  if (!observed) return undefined;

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

function parseFunctionalState(pseudo: Pseudo): string {
  const name = pseudo.value.slice(1);
  if (!selectorListStates.has(name)) {
    return pseudo.toString().slice(1);
  }
  const branches: string[] = [];
  for (const selector of pseudo.nodes) {
    const clone = selector.clone();
    if (clone.nodes[0]) clone.nodes[0].spaces.before = '';
    if (clone.nodes.at(-1)) clone.nodes.at(-1)!.spaces.after = '';
    const text = clone.toString();
    if (text) branches.push(text);
  }
  const canonical = [...new Set(branches)].sort();
  return canonical.length > 0 ? `${name}(${canonical.join(',')})` : pseudo.toString().slice(1);
}

function parseAttributeCondition(node: Attribute): ParsedAttributeCondition {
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
