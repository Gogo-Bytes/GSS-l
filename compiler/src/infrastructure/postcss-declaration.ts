import type { Declaration, Input } from 'postcss';
import { asciiLowercase, declarationValue, indexDeclarationSource } from '../domain/css-syntax.js';

const indexes = new WeakMap<Input, ReturnType<typeof indexDeclarationSource>>();

export function declarationSource(node: Declaration) {
  const source = node.source;
  if (!source?.start || !source.end) {
    throw new Error('Missing CSS declaration source span.');
  }
  let read = indexes.get(source.input);
  if (!read) {
    read = indexDeclarationSource(source.input.css);
    indexes.set(source.input, read);
  }
  return read(source.start.offset, source.end.offset);
}

export function readDeclaration(node: Declaration, context: 'style' | 'descriptor' | 'physical') {
  const { name, value: original } = declarationSource(node);
  const underscoreHack = node.raws.before?.endsWith('_');
  const spelling = name?.raw ?? (underscoreHack ? `_${node.prop}` : node.prop);
  const escaped = Boolean(name?.raw.includes('\\'));
  const custom = Boolean(name?.value.startsWith('--') && name.value !== '--');
  const customValue = isCustomValue(node, name?.value, context !== 'descriptor' && custom);
  const normalized = node.value + (node.important ? (node.raws.important ?? ' !important') : '');
  const value = declarationValue(original, normalized, customValue);

  if (context === 'physical') {
    return {
      property: underscoreHack ? spelling.slice(1) : spelling,
      ...value
    };
  }

  const decodedStandard =
    context === 'style' && name !== undefined && escaped && !custom
      ? asciiLowercase(name.value)
      : undefined;
  return {
    ...resolveAuthoredProperty(spelling, decodedStandard, escaped, custom),
    ...value
  };
}

function isCustomValue(node: Declaration, name: string | undefined, custom: boolean): boolean {
  if (custom || node.prop.startsWith('--')) {
    return true;
  }
  return (
    node.parent?.type === 'atrule' &&
    asciiLowercase(node.parent.name) === 'property' &&
    name !== undefined &&
    asciiLowercase(name) === 'initial-value'
  );
}

function resolveAuthoredProperty(
  spelling: string,
  decodedStandard: string | undefined,
  escaped: boolean,
  custom: boolean
): { property: string; authoredProperty?: string } {
  const property =
    decodedStandard ?? (spelling.startsWith('--') ? spelling : asciiLowercase(spelling));
  const hasAlternateSpelling =
    decodedStandard !== undefined || (escaped && custom && !spelling.startsWith('--'));
  return {
    property,
    ...(hasAlternateSpelling ? { authoredProperty: spelling } : {})
  };
}
