import type { AnyNode } from 'postcss';
import { parseCss } from '../infrastructure/parse-css.js';
import type { ParsedDeclaration } from '../domain/parsed-stylesheet.js';
import { propertySpelling } from '../domain/declaration-name.js';
import { assetOccurrences, serializeString } from '../domain/css-syntax.js';
import { conditionQuery } from '../infrastructure/postcss-at-rules.js';
import { readDeclaration } from '../infrastructure/postcss-declaration.js';

export type AssetBindings = ReadonlyMap<string, string>;
export type AssetUrlResolver = (identity: string) => string;
type ValuePart = string | { asset: string };

/** Typed parts distinguish an asset identity from authored text that happens to look like one. */
export function identifyAssetValue(
  value: string,
  bindings: AssetBindings
): { value: string; assetValue?: true } {
  if (bindings.size === 0) {
    return { value };
  }
  const parts: ValuePart[] = [];
  let offset = 0;
  for (const occurrence of assetOccurrences(value)) {
    const identity = bindings.get(occurrence.url);
    if (identity === undefined) {
      continue;
    }
    parts.push(value.slice(offset, occurrence.start), { asset: identity });
    offset = occurrence.end;
  }
  if (parts.length === 0) {
    return { value };
  }
  parts.push(value.slice(offset));
  // Preserve the established ASCII-escaped asset serialization and exact Unicode
  // sequence. The general readable-name encoder also preserves Unicode sequences.
  const serialized = JSON.stringify(parts)
    .split('')
    .map((character) =>
      character.charCodeAt(0) <= 127
        ? character
        : `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
    )
    .join('');
  return { value: serialized, assetValue: true };
}

export function identifyDeclaration(declaration: ParsedDeclaration, bindings: AssetBindings) {
  const spelling = propertySpelling(declaration);
  return {
    property: spelling,
    ...identifyAssetValue(declaration.value, bindings),
    important: declaration.important,
    ...(declaration.fallbacks?.length
      ? {
          fallbackValues: declaration.fallbacks.map(({ property, value }) => ({
            ...identifyAssetValue(value, bindings),
            ...(property !== spelling ? { property } : {})
          }))
        }
      : {})
  };
}

export function renderAssetValue(
  value: { value: string; assetValue?: true },
  resolve: AssetUrlResolver
): string {
  if (!value.assetValue) {
    return value.value;
  }
  const parts: ValuePart[] = JSON.parse(value.value);
  return parts
    .map((part) =>
      typeof part === 'string' ? part : `url(${serializeString(resolve(part.asset))})`
    )
    .join('');
}

export function bindCssAssets(
  css: string,
  bindings: AssetBindings
): {
  assetIdentity?: string;
  renderCss?: (resolve: AssetUrlResolver) => string;
} {
  if (bindings.size === 0) {
    return {};
  }
  const root = parseCss(css);
  let bound = false;
  function describe(node: AnyNode): unknown {
    if (node.type === 'decl') {
      const declaration = readDeclaration(node, 'physical');
      const value = identifyAssetValue(declaration.value, bindings);
      bound ||= value.assetValue === true;
      return ['declaration', declaration.property, declaration.important, value];
    }
    if (node.type === 'comment') {
      return ['comment', node.text];
    }
    const children = node.nodes?.map(describe) ?? [];
    if (node.type === 'atrule') {
      return ['at-rule', node.name, conditionQuery(node), children];
    }
    if (node.type === 'rule') {
      return ['rule', node.selector, children];
    }
    return [node.type, children];
  }
  const description = describe(root);
  if (!bound) {
    return {};
  }
  return {
    assetIdentity: JSON.stringify(['bound-css', description]),
    renderCss(resolve) {
      const rendered = root.clone();
      rendered.walkDecls((declaration) => {
        const value = identifyAssetValue(readDeclaration(declaration, 'physical').value, bindings);
        if (value.assetValue) {
          declaration.value = renderAssetValue(value, resolve);
        }
      });
      return rendered.toString();
    }
  };
}
