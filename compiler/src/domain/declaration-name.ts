import { tokenize, tokenTypes } from 'css-tree/tokenizer';
import { ident } from 'css-tree/utils';
import type { ParsedDeclaration } from './parsed-stylesheet.js';

export function asciiLowercase(name: string): string {
  return name.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

/** Decode only the exact identifier span, either standalone or within the original declaration prefix. */
export function escapedPropertyIdent(spelling: string, before = '', between?: string): string | undefined {
  if (!spelling.includes('\\')) return undefined;
  const text = ` ${before}${spelling}${between ?? ''}`; // Do not treat a leading U+FEFF as a stylesheet BOM.
  const nameStart = 1 + before.length;
  const tokens: number[] = [];
  let decoded: string | undefined;
  tokenize(text, (type, start, end) => {
    if (type === tokenTypes.WhiteSpace || type === tokenTypes.Comment || (!tokens.length && type === tokenTypes.Semicolon)) return;
    if (!tokens.length && type === tokenTypes.Ident && start === nameStart && end === nameStart + spelling.length) {
      decoded = ident.decode(spelling);
    }
    tokens.push(type);
  });
  const complete = between === undefined ? tokens.length === 1 : tokens.length === 2 && tokens[1] === tokenTypes.Colon;
  return complete ? decoded : undefined;
}

/** A comparison key for a complete custom identifier, never a replacement spelling for output. */
export function customIdentifierKey(spelling: string): string {
  const decoded = escapedPropertyIdent(spelling);
  return decoded?.startsWith('--') ? ident.encode(decoded) : spelling;
}

/** Admission may use a different key. The transformer, emitter and atom identity use this spelling. */
export function propertySpelling(d: Pick<ParsedDeclaration, 'property' | 'authoredProperty'>): string {
  return d.authoredProperty ?? d.property;
}
