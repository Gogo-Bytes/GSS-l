import type postcss from 'postcss';
import {
  asciiLowercase,
  assetOccurrences,
  importReference,
  serializeString,
  wholeIdentifier
} from '../domain/css-syntax.js';
import { parseCss } from '../infrastructure/parse-css.js';
import { declarationSource } from '../infrastructure/postcss-declaration.js';
import type { GssAssetDependency } from '../public-types.js';

type ReferenceSpan = GssAssetDependency & {
  start: number;
  end: number;
};

export type ExternalCssInspection = {
  readonly dependencies: readonly GssAssetDependency[];
  render(resolve: (dependency: GssAssetDependency) => string | undefined): string;
};

function decodedAtRuleName(node: postcss.AtRule): string {
  const decoded = node.name.includes('\\')
    ? (wholeIdentifier(node.name)?.value ?? node.name)
    : node.name;
  return asciiLowercase(decoded);
}

function atRuleSpan(node: postcss.AtRule): { start: number; end: number } {
  const start = node.source?.start?.offset;
  if (start === undefined) {
    throw new Error('Missing external CSS at-rule source span.');
  }
  const end = node.source?.end?.offset ?? start + 1 + node.name.length;
  return { start, end };
}

function collectHeaderNodes(root: postcss.Root, css: string) {
  const imports: ReferenceSpan[] = [];
  const layers: { start: number; end: number; text: string; afterImportCount: number }[] = [];
  for (const node of root.nodes) {
    if (node.type === 'comment') {
      continue;
    }
    if (node.type !== 'atrule' || node.nodes) {
      break;
    }
    const name = decodedAtRuleName(node);
    if (name === 'charset') {
      continue;
    }
    if (name === 'layer') {
      const { start, end } = atRuleSpan(node);
      const text = css.slice(start, end);
      layers.push({
        start,
        end,
        text: text.endsWith(';') ? text : `${text};`,
        afterImportCount: imports.length
      });
      continue;
    }
    if (name !== 'import') {
      break;
    }
    const { start, end } = atRuleSpan(node);
    const ref = importReference(css.slice(start, end));
    if (ref) {
      imports.push({
        kind: 'import',
        url: ref.url,
        start: start + ref.start,
        end: start + ref.end
      });
    }
  }
  return { imports, layers };
}

function applyReplacements(
  css: string,
  replacements: readonly { start: number; end: number; replacement: string }[]
): string {
  if (replacements.length === 0) {
    return css;
  }
  let output = '';
  let offset = 0;
  for (const { start, end, replacement } of replacements) {
    output += css.slice(offset, start) + replacement;
    offset = end;
  }
  return output + css.slice(offset);
}

/** Losslessly discover and rewrite static @import and asset URLs in plain external CSS. */
export function inspectExternalCss(source: string, from?: string): ExternalCssInspection {
  const root = parseCss(source, from);
  const css = root.source?.input.css ?? source;
  const bom = root.source?.input.hasBOM ? '\uFEFF' : '';
  const { imports } = collectHeaderNodes(root, css);
  const spans: ReferenceSpan[] = [...imports];

  root.walkDecls((node) => {
    if (node.parent?.type === 'root') {
      return;
    }
    const { value, valueStart } = declarationSource(node);
    if (value === undefined || valueStart === undefined) {
      return;
    }
    for (const occurrence of assetOccurrences(value)) {
      spans.push({
        kind: 'asset',
        url: occurrence.url,
        start: valueStart + occurrence.start,
        end: valueStart + occurrence.end
      });
    }
  });

  spans.sort((left, right) => left.start - right.start);
  const seen = new Set<string>();
  const dependencies: GssAssetDependency[] = [];
  for (const { kind, url } of spans) {
    const key = `${kind}\0${url}`;
    if (!seen.has(key)) {
      seen.add(key);
      dependencies.push({ kind, url });
    }
  }

  return {
    dependencies,
    render(resolve) {
      const replacements: { start: number; end: number; replacement: string }[] = [];
      for (const span of spans) {
        const nextUrl = resolve({ kind: span.kind, url: span.url });
        if (nextUrl !== undefined) {
          replacements.push({
            start: span.start,
            end: span.end,
            // String form stays valid even with zero trivia or hex-escaped @import keywords.
            replacement:
              span.kind === 'import' ? serializeString(nextUrl) : `url(${serializeString(nextUrl)})`
          });
        }
      }
      return bom + applyReplacements(css, replacements);
    }
  };
}

function isRemoteImportUrl(url: string): boolean {
  // Scheme length >= 2 avoids treating Windows drive letters (e.g. C:\...) as remote schemes.
  return /^(?:[a-z][a-z\d+.-]+:|\/\/|#)/i.test(url);
}

/** Move header `@layer ...;` statements that precede bundler-inlined imports into virtual imports so bundlers preserve layer registration order. */
export function hoistImportHeaderLayers(
  source: string,
  createImportUrl: (layerStatement: string) => string
): string {
  if (!source.includes('@')) {
    return source;
  }
  const root = parseCss(source);
  const css = root.source?.input.css ?? source;
  const bom = root.source?.input.hasBOM ? '\uFEFF' : '';
  const { imports, layers } = collectHeaderNodes(root, css);
  let lastLocalImportIndex = -1;
  for (const [index, entry] of imports.entries()) {
    if (!isRemoteImportUrl(entry.url)) {
      lastLocalImportIndex = index;
    }
  }
  if (lastLocalImportIndex < 0) {
    return source;
  }
  const replacements = layers
    .filter((layer) => layer.afterImportCount <= lastLocalImportIndex)
    .map((layer) => ({
      start: layer.start,
      end: layer.end,
      replacement: `@import url(${serializeString(createImportUrl(layer.text))});`
    }));
  if (replacements.length === 0) {
    return source;
  }
  return bom + applyReplacements(css, replacements);
}
