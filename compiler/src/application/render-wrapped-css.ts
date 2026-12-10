import type { ParsedCondition } from '../domain/parsed-stylesheet.js';

export function renderWrappedCss(
  lines: readonly string[],
  conditions: readonly ParsedCondition[],
  layer?: string | null
): string {
  const wrappers = conditions.map(({ kind, query }) => (query ? `@${kind} ${query}` : `@${kind}`));
  if (layer) wrappers.unshift(`@layer ${layer}`);
  if (wrappers.length === 0) return lines.join('\n');
  const indent = '  '.repeat(wrappers.length);
  return [
    ...wrappers.map((wrapper, depth) => `${'  '.repeat(depth)}${wrapper} {`),
    ...lines.map((line) => indent + line),
    ...wrappers.map((_, index) => `${'  '.repeat(wrappers.length - index - 1)}}`)
  ].join('\n');
}
