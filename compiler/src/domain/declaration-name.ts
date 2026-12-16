import { serializeIdentifier, wholeIdentifier } from './css-syntax.js';
import type { ParsedDeclaration } from './parsed-stylesheet.js';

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
