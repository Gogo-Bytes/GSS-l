import type postcss from 'postcss';
import {
  asciiLowercase,
  cssToken,
  cssTokens,
  fontFamilyName,
  keyframesName,
  serializeIdentifier,
  trimCssWhitespace,
  wholeIdentifier
} from '../domain/css-syntax.js';
import type {
  ParsedCondition,
  ParsedDeclaration,
  ParsedFontFaceResource,
  ParsedKeyframesRegistration,
  ParsedPropertyRegistration,
  SourceSpan
} from '../domain/parsed-stylesheet.js';
import { declarationSource, readDeclaration } from './postcss-declaration.js';

export type SourceSpanReader = (node: postcss.Node) => SourceSpan;

function resourceDeclarations(
  nodes: readonly postcss.ChildNode[],
  spanOf: SourceSpanReader,
  context: 'style' | 'descriptor'
): ParsedDeclaration[] | undefined {
  const declarations: ParsedDeclaration[] = [];
  for (const child of nodes) {
    if (child.type === 'comment') {
      continue;
    }
    if (child.type !== 'decl') {
      return undefined;
    }
    const declaration = { source: spanOf(child), ...readDeclaration(child, context) };
    if (declaration.important) {
      return undefined;
    }
    declarations.push(declaration);
  }
  return declarations;
}

export function parseFontFaceResource(
  node: postcss.AtRule,
  isTopLevel: boolean,
  spanOf: SourceSpanReader
): ParsedFontFaceResource | Pick<ParsedFontFaceResource, 'kind' | 'name'> | undefined {
  if (!node.nodes || node.params) {
    return undefined;
  }
  const declarations: ParsedDeclaration[] = [];
  let canPlan = isTopLevel;
  let name: string | undefined;
  let hasSrc = false;
  for (const child of node.nodes) {
    if (child.type === 'comment') {
      continue;
    }
    if (child.type !== 'decl') {
      canPlan = false;
      continue;
    }
    const descriptor = declarationSource(child).name;
    const declaration = readDeclaration(child, 'descriptor');
    if (!descriptor || declaration.important) {
      canPlan = false;
      continue;
    }
    const key = asciiLowercase(descriptor.value);
    if (key === 'font-family') {
      name = fontFamilyName(declaration.value) ?? name;
    } else if (key === 'src') {
      hasSrc ||= Boolean(declaration.value);
    }
    declarations.push({ source: spanOf(child), ...declaration });
  }
  if (name === undefined || !hasSrc) {
    return undefined;
  }
  // Ownership recognizes escapes, but planning requires both literal descriptor names.
  const properties = new Set(declarations.map(({ property }) => property));
  if (!canPlan || !properties.has('font-family') || !properties.has('src')) {
    return { kind: 'font-face', name };
  }
  return { kind: 'font-face', name, declarations, source: spanOf(node) };
}

export function parseKeyframesRegistration(
  node: postcss.AtRule,
  conditions: readonly ParsedCondition[],
  layer: string | null,
  spanOf: SourceSpanReader
): ParsedKeyframesRegistration | undefined {
  const name = node.params;
  if (!node.nodes || keyframesName(name) !== name) {
    return undefined;
  }

  const frames: ParsedKeyframesRegistration['frames'][number][] = [];
  for (const child of node.nodes) {
    if (child.type === 'comment') {
      continue;
    }
    if (child.type !== 'rule') {
      return undefined;
    }
    const selector = asciiLowercase(trimCssWhitespace(child.selector));
    if (!isKeyframeSelector(selector)) {
      return undefined;
    }
    const declarations = resourceDeclarations(child.nodes, spanOf, 'style');
    if (!declarations) {
      return undefined;
    }
    frames.push({ selector, declarations, source: spanOf(child) });
  }
  return { kind: 'keyframes', name, conditions, layer, frames, source: spanOf(node) };
}

function isKeyframeSelector(selector: string): boolean {
  return selector.split(',').every((part) => {
    const value = trimCssWhitespace(part);
    if (value === 'from' || value === 'to') {
      return true;
    }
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

export function parsePropertyRegistration(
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
  if (!declarations) {
    return undefined;
  }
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

/** Preserve escaped separators in a segment. Literal dots and # are internal path delimiters. */
export function parseLayerNames(value: string): string[] {
  const names: string[] = [];
  let name = '';
  let spaced = false;
  for (const token of cssTokens(value)) {
    if (token.type === cssToken.Comment) {
      continue;
    }
    if (token.type === cssToken.WhiteSpace) {
      // Whitespace around a list comma is allowed, but "a . b" is not a.b.
      if (name.endsWith('.')) {
        return [];
      }
      spaced = true;
      continue;
    }
    const part = value.slice(token.start, token.end);
    if (!name || name.endsWith('.')) {
      const ident = wholeIdentifier(part);
      if (!ident) {
        return [];
      }
      name += serializeIdentifier(ident.value)
        .replaceAll('\\.', '\\2e ')
        .replaceAll('\\#', '\\23 ');
    } else if (part === '.' && !spaced) {
      name += '.';
    } else if (token.type === cssToken.Comma) {
      names.push(name);
      name = '';
    } else {
      return [];
    }
    spaced = false;
  }
  if (!name || name.endsWith('.')) {
    return [];
  }
  return [...names, name];
}
