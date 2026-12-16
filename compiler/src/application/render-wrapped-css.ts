import type { ParsedCondition } from '../domain/parsed-stylesheet.js';

export function renderWrappedCss(
  lines: readonly string[],
  conditions: readonly ParsedCondition[],
  layer?: string | null
): string {
  const wrappers = conditions.map(({ kind, query, renderedQuery }) =>
    query ? `@${kind} ${renderedQuery ?? query}` : `@${kind}`
  );
  // A named layer can be re-opened per rule. An anonymous ancestor must
  // instead be emitted once for all of its descendants by assembleLayerBlocks.
  const depth = layer?.includes('#') ? layer.split('.').length : 0;
  if (layer && !depth) {
    wrappers.unshift(`@layer ${layer}`);
  }
  if (wrappers.length === 0 && !depth) {
    return lines.join('\n');
  }
  const indent = '  '.repeat(depth + wrappers.length);
  return [
    ...wrappers.map((wrapper, index) => `${'  '.repeat(depth + index)}${wrapper} {`),
    ...lines.map((line) => indent + line),
    ...wrappers.map((_, index) => `${'  '.repeat(depth + wrappers.length - index - 1)}}`)
  ].join('\n');
}

/** Preserve the order of first appearances, including anonymous layers between
 * named siblings. Keep each mapped rule intact so its own source offsets apply. */
export function assembleLayerBlocks<T extends { css: string; layer: string | null | undefined }>(
  layers: readonly string[],
  configured: readonly string[] | undefined,
  blocks: readonly T[],
  registered: ReadonlySet<string>
): (T | { css: string })[] {
  if (!layers.some((name) => name.includes('#'))) {
    const prelude = (configured?.length ? configured : layers.length > 1 ? layers : []).filter(
      (name) => !registered.has(name)
    );
    return prelude.length ? [{ css: `@layer ${prelude.join(', ')};` }, ...blocks] : [...blocks];
  }

  type Layer = { children: Map<string, Layer>; blocks: T[] };
  const root: Layer = { children: new Map(), blocks: [] };
  const byPath = new Map<string, Layer>();
  for (const path of layers) {
    let parent = root;
    for (const part of path.split('.')) {
      let child = parent.children.get(part);
      if (!child) {
        child = { children: new Map(), blocks: [] };
        parent.children.set(part, child);
      }
      parent = child;
    }
    byPath.set(path, parent);
  }
  for (const block of blocks) {
    const parent = block.layer?.includes('#') ? byPath.get(block.layer)! : root;
    parent.blocks.push(block);
  }

  const output: (T | { css: string })[] = [];
  function emit(layer: Layer, indent: string) {
    for (const [name, child] of layer.children) {
      const anonymous = name.startsWith('#');
      if (!anonymous && !child.blocks.length && !child.children.size) {
        if (indent || !registered.has(name)) {
          output.push({ css: `${indent}@layer ${name};` });
        }
        continue;
      }
      output.push({ css: `${indent}@layer${anonymous ? '' : ' ' + name} {` });
      emit(child, indent + '  ');
      output.push({ css: indent + '}' });
    }
    for (const block of layer.blocks) {
      output.push(block);
    }
  }
  emit(root, '');
  return output;
}
