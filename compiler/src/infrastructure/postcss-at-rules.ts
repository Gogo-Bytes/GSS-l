import type postcss from 'postcss';
import type { ParsedStylesheet } from '../application/css-parser-port.js';
import { asciiLowercase, containerConditionQuery, wholeIdentifier } from '../domain/css-syntax.js';
import { paddedFontName } from '../domain/font-names.js';
import type { ParsedCondition } from '../domain/parsed-stylesheet.js';
import { declarationSource } from './postcss-declaration.js';
import type { SourceSpanReader } from './postcss-resource-parser.js';
import { paddedFontNameFailure, unsupportedAtRule } from './postcss-syntax-diagnostics.js';

const wrapperConditionKinds = new Set<ParsedCondition['kind']>([
  'media',
  'supports',
  'container',
  'scope',
  'starting-style'
]);

export function conditionQuery(node: postcss.AtRule): string {
  if (node.name !== 'container') {
    return node.params;
  }
  const raw = node.raws.params?.value === node.params ? node.raws.params.raw : undefined;
  return containerConditionQuery(raw, node.params);
}

export function isSupportedConditionKind(name: string): name is ParsedCondition['kind'] {
  return wrapperConditionKinds.has(name as ParsedCondition['kind']);
}

const keyframes = new Set([
  'keyframes',
  '-webkit-keyframes',
  '-moz-keyframes',
  '-o-keyframes',
  '-ms-keyframes'
]);

export function isKeyframesRule(name: string): boolean {
  return keyframes.has(name);
}

export function isKeyframe(node: postcss.Rule): boolean {
  return node.parent?.type === 'atrule' && isKeyframesRule(node.parent.name);
}

const resources = new Set([
  'font-face',
  'property',
  'page',
  'counter-style',
  'font-feature-values',
  'font-palette-values',
  'position-try',
  'view-transition',
  'color-profile'
]);

const pageMargins = new Set([
  'top-left-corner',
  'top-left',
  'top-center',
  'top-right',
  'top-right-corner',
  'bottom-left-corner',
  'bottom-left',
  'bottom-center',
  'bottom-right',
  'bottom-right-corner',
  'left-top',
  'left-middle',
  'left-bottom',
  'right-top',
  'right-middle',
  'right-bottom'
]);

const fontFeatures = new Set([
  'annotation',
  'styleset',
  'stylistic',
  'character-variant',
  'swash',
  'ornaments'
]);

// Conditional groups inherit a style rule’s declaration context until a nested @scope.
export function inStyleRule(node: postcss.AtRule | postcss.Rule): boolean {
  let parent = node.parent;
  while (parent?.type === 'atrule' && parent.name !== 'scope') {
    parent = parent.parent;
  }
  return parent?.type === 'rule';
}

function supportsStatement(node: postcss.AtRule, name: string): boolean {
  if (name === 'layer') {
    return !inStyleRule(node);
  }
  return node.parent?.type === 'root' && ['charset', 'import', 'custom-media'].includes(name);
}

function supportsAtRule(node: postcss.AtRule, name: string): boolean {
  const parent = node.parent;
  if (parent?.type === 'rule' && isKeyframe(parent)) {
    return false;
  }
  if (parent?.type === 'atrule') {
    if (parent.name === 'page') {
      return !!node.nodes && pageMargins.has(name);
    }
    if (parent.name === 'font-feature-values') {
      return !!node.nodes && fontFeatures.has(name);
    }
    if (parent.name !== 'layer' && !isSupportedConditionKind(parent.name)) {
      return false;
    }
  }
  if (!node.nodes) {
    return supportsStatement(node, name);
  }
  if (name === 'layer' || isSupportedConditionKind(name)) {
    return true;
  }
  return (isKeyframesRule(name) || resources.has(name)) && !inStyleRule(node);
}

// PostCSS can move a trailing escaped space out of the name into `between`.
export function authoredPrelude(node: postcss.AtRule): string {
  const { afterName = '', params, between = '' } = node.raws;
  return afterName + (params?.raw ?? node.params) + between;
}

function isFontProperty(
  node: postcss.Declaration,
  property: string
): property is 'font' | 'font-family' | 'src' {
  const parent = node.parent;
  if (parent?.type === 'atrule') {
    const { name } = parent;
    if (name === 'font-face') {
      return property === 'font-family' || property === 'src';
    }
    if (name === 'font-palette-values') {
      return property === 'font-family';
    }
    if (
      name !== 'page' &&
      !pageMargins.has(name) &&
      name !== 'layer' &&
      !isSupportedConditionKind(name)
    ) {
      return false;
    }
  }
  return property === 'font' || property === 'font-family';
}

function checkFontDeclaration(node: postcss.Declaration, spanOf: SourceSpanReader) {
  const { name, value, valueStart } = declarationSource(node);
  if (!name || value === undefined || valueStart === undefined || node.parent?.type === 'root') {
    return undefined;
  }
  const property = asciiLowercase(name.value);
  if (!isFontProperty(node, property)) {
    return undefined;
  }
  const match = paddedFontName(value, property);
  if (match) {
    const span = spanOf(node);
    const base = span.start + valueStart - name.start;
    return paddedFontNameFailure(span.sourceId, {
      start: base + match.start,
      end: base + match.end
    });
  }
  return undefined;
}

export function validateAuthoredSyntax(
  root: postcss.Root,
  spanOf: SourceSpanReader
): ParsedStylesheet | undefined {
  let failure: ParsedStylesheet | undefined;
  root.walk((node) => {
    if (node.type === 'decl') {
      failure = checkFontDeclaration(node, spanOf);
      return failure ? false : undefined;
    }
    if (node.type !== 'atrule') {
      return;
    }
    const name = asciiLowercase(
      node.name.includes('\\') ? (wholeIdentifier(node.name)?.value ?? node.name) : node.name
    );
    if (!supportsAtRule(node, name)) {
      failure = unsupportedAtRule(spanOf(node), name, node.name.length);
      return false;
    }
    if (name === 'font-feature-values') {
      const match = paddedFontName(authoredPrelude(node), 'font-family');
      if (match) {
        const span = spanOf(node);
        const base = span.start + 1 + node.name.length;
        failure = paddedFontNameFailure(span.sourceId, {
          start: base + match.start,
          end: base + match.end
        });
        return false;
      }
    }
    node.name = name;
  });
  return failure;
}
