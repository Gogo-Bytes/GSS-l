import type { Declaration, Input } from 'postcss';
import { asciiLowercase, declarationValue, indexDeclarationSource } from '../domain/css-syntax.js';

// Nesting clones preserve the authored Source; a host serialization has its own Input and coordinates.
const indexes = new WeakMap<Input, ReturnType<typeof indexDeclarationSource>>();
export function declarationSource(node: Declaration) {
  const source = node.source;
  if (!source?.start || !source.end) throw new Error('Missing CSS declaration source span.');
  let read = indexes.get(source.input);
  if (!read) { read = indexDeclarationSource(source.input.css); indexes.set(source.input, read); }
  return read(source.start.offset, source.end.offset);
}

/** Read the same declaration facts for authored rules, animation steps and serialized host CSS. */
export function readDeclaration(node: Declaration, context: 'style' | 'flat-external' | 'descriptor' | 'physical') {
  const { name, value: original } = declarationSource(node);
  const underscoreHack = node.raws.before?.endsWith('_');
  const spelling = name?.raw ?? (underscoreHack ? '_' + node.prop : node.prop);
  const escaped = name?.raw.includes('\\');
  const custom = name?.value.startsWith('--') && name.value !== '--';
  const customValue = node.prop.startsWith('--') || (context !== 'descriptor' && !!custom);
  const normalized = node.value + (node.important ? node.raws.important ?? ' !important' : '');
  const value = declarationValue(original, normalized, customValue);
  // Authored fallback retains the hack; host output historically uses PostCSS's prefix-free property.
  if (context === 'physical') return { property: underscoreHack ? spelling.slice(1) : spelling, ...value };
  const escapedOpacity = context === 'flat-external' && name && escaped && asciiLowercase(name.value) === 'opacity';
  const property = escapedOpacity ? 'opacity' : spelling.startsWith('--') ? spelling : asciiLowercase(spelling);
  const alternate = escapedOpacity || (escaped && custom && !spelling.startsWith('--'));
  return { property, ...(alternate && { authoredProperty: spelling }), ...value };
}
