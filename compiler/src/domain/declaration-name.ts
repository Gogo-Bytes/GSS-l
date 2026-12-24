import { serializeIdentifier, wholeIdentifier } from './css-syntax.js';
import type { ParsedDeclaration } from './parsed-stylesheet.js';

/** CSS Fonts §5.1: compare without normalization or locale tailoring. */
export function fontFamilyKey(name: string): string {
  // Uppercasing expands ß to SS; dotless ı must stay distinct from I.
  return Array.from(name, (c) => (c === '\u0131' ? c : c.toLowerCase().toUpperCase())).join('');
}

/** A comparison key for a complete custom identifier, never a replacement spelling for output. */
export function customIdentifierKey(spelling: string): string {
  const name = spelling.includes('\\') ? wholeIdentifier(spelling) : undefined;
  return name?.value.startsWith('--') ? serializeIdentifier(name.value) : spelling;
}

/** Admission may use a different key. The transformer, emitter and atom identity use this spelling. */
export function propertySpelling(
  d: Pick<ParsedDeclaration, 'property' | 'authoredProperty'>
): string {
  return d.authoredProperty ?? d.property;
}
