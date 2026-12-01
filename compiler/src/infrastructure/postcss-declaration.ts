import { ident } from 'css-tree/utils';
import { tokenize, tokenTypes } from 'css-tree/tokenizer';
import type { Declaration, Source } from 'postcss';
import type { ParsedDeclaration } from '../domain/parsed-stylesheet.js';
import { asciiLowercase, escapedPropertyIdent } from '../domain/declaration-name.js';

type DeclarationValue = Pick<ParsedDeclaration, 'value' | 'important'>;

function endsWithEscape(text: string, end = text.length): boolean {
  let start = end;
  while (text[start - 1] === '\\') start--;
  return (end - start) % 2 === 1;
}

// Without a semicolon PostCSS can put the escaped character just outside the declaration span.
export function escapedSpaceAfter(source: Source | undefined): string {
  if (!source?.end) return '';
  const css = source.input.css, end = source.end.offset;
  const space = css[end];
  return (space === ' ' || space === '\t') && endsWithEscape(css, end) ? space : '';
}

const blockEnd = new Map([
  [tokenTypes.Function, tokenTypes.RightParenthesis], [tokenTypes.LeftParenthesis, tokenTypes.RightParenthesis],
  [tokenTypes.LeftSquareBracket, tokenTypes.RightSquareBracket], [tokenTypes.LeftCurlyBracket, tokenTypes.RightCurlyBracket]
]);

function splitPriority(value: string, custom: boolean): DeclarationValue {
  const text = ' ' + value; // A leading U+FEFF in a value is not a stylesheet BOM.
  const blocks: number[] = [];
  let end = 0, beforeBang = -1, valueEnd = -1, keepComments = false;
  tokenize(text, (type, start, next) => {
    if (type === tokenTypes.WhiteSpace) return;
    if (type === tokenTypes.Comment) {
      // Removing a trailing comment can change what var() substitutes after an escaped blank.
      if (keepComments) end = next;
      return;
    }
    keepComments = custom && text[next - 2] === '\\' && (text[next - 1] === ' ' || text[next - 1] === '\t');
    valueEnd = beforeBang >= 0 && type === tokenTypes.Ident && /^important$/i.test(ident.decode(text.slice(start, next)))
      ? beforeBang : -1;
    beforeBang = blocks.length === 0 && type === tokenTypes.Delim && text[start] === '!' ? end : -1;
    const close = blockEnd.get(type);
    if (close !== undefined) blocks.push(close);
    else if (type === blocks.at(-1)) blocks.pop();
    end = next;
  });
  return { value: text.slice(0, valueEnd >= 0 ? valueEnd : end).replace(/^[ \t\n\f\r]+/, ''), important: valueEnd >= 0 };
}

/** PostCSS separates a legacy hack prefix and the separator from .prop. Only promote a proven whole ident. */
export function readDeclaration(node: Declaration, context: 'style' | 'flat-external' | 'resource' | 'physical') {
  const { before, between } = node.raws;
  const spelling = before?.endsWith('_') ? '_' + node.prop : node.prop;
  const decoded = escapedPropertyIdent(node.prop, before, between ?? ':');
  const escapedCustom = decoded !== undefined && decoded.startsWith('--') && decoded !== '--';
  // Resource values participate in registration identity. Keep their former value treatment until that policy changes.
  const customValue = node.prop.startsWith('--') || (context !== 'resource' && escapedCustom);
  const value = declarationValue(node, context === 'physical' ? 'physical' : 'authored', customValue);
  if (context === 'physical') return { property: node.prop, ...value };

  const escapedOpacity = context === 'flat-external' && decoded !== undefined && asciiLowercase(decoded) === 'opacity';
  const property = escapedOpacity ? 'opacity' : spelling.startsWith('--') ? spelling : asciiLowercase(spelling);
  const authoredProperty = (escapedCustom || escapedOpacity) && spelling !== property ? spelling : undefined;
  return { property, ...(authoredProperty !== undefined && { authoredProperty }), ...value };
}

function declarationValue(declaration: Declaration, input: 'authored' | 'physical', custom: boolean): DeclarationValue {
  // Trim CSS whitespace only; NBSP and other non-ASCII spaces can belong to an identifier.
  const trimmed = declaration.value.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '');
  const escapedEnd = endsWithEscape(trimmed);
  // A host stage already serialized the value. Keep its formatting unless PostCSS split an escape.
  if (input === 'physical' && !escapedEnd) return { value: declaration.value, important: declaration.important === true };
  // PostCSS may either miss an escaped keyword or split a suffix that is not a priority.
  const suffix = declaration.important ? declaration.raws.important ?? ' !important' : '';
  const text = declaration.value + suffix;
  if (!escapedEnd && !text.includes('!')) return { value: trimmed, important: false };
  const parsed = splitPriority(text, custom);
  const raw = (declaration.raws.value?.raw ?? declaration.value) + suffix;
  const authoredText = raw.endsWith('\\') ? raw + escapedSpaceAfter(declaration.source) : raw;
  if (authoredText !== text) {
    const authored = splitPriority(authoredText, custom);
    // Keep PostCSS's comment normalization unless it changes priority or touches a CSS escape in the value.
    if (authored.important !== parsed.important || authored.value.includes('\\')) return authored;
  }
  return parsed;
}
