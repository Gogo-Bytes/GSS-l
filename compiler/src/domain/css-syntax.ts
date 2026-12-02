import { tokenize, tokenTypes as T } from 'css-tree/tokenizer';
import { ident, string } from 'css-tree/utils';
import { tokenizer, tokenize as tokenizeUrl, TokenType, isTokenWhiteSpaceOrComment } from '@csstools/css-tokenizer';

export const serializeIdentifier = ident.encode, serializeString = string.encode;
export const asciiLowercase = (value: string) => value.replace(/[A-Z]/g, letter => letter.toLowerCase());
export { T as cssToken };
type Token = { type: number; start: number; end: number };
const trivia = (t: Token) => t.type === T.WhiteSpace || t.type === T.Comment;
// CSS input replaces NULL and lone surrogates. Neither replacement changes UTF-16 offsets.
const scalars = (text: string) => text.replace(/[\0\p{Surrogate}]/gu, '\uFFFD');

function scan(text: string, offset: number) {
  const tokens: Token[] = [];
  // A leading U+FEFF here is fragment data, not a stylesheet BOM.
  tokenize(';' + text.slice(offset), (type, start, end) => {
    if (start) tokens.push({ type, start: offset + start - 1, end: offset + end - 1 });
  });
  return tokens;
}

/** Token boundaries in original UTF-16 coordinates, including opaque unquoted URL paths. */
export function cssTokens(text: string): Token[] {
  const input = scalars(text);
  let stream = scan(input, 0);
  if (!input.includes('\\')) return stream;
  const tokens: Token[] = [];
  for (let i = 0; i < stream.length; i++) {
    const t = stream[i]!;
    const head = t.type === T.Function ? input.slice(t.start, t.end - 1) : '';
    if (head.includes('\\') && asciiLowercase(ident.decode(head)) === 'url') {
      // CSSTree recognizes this whole name, but only literal url(...) gets URL-token boundaries.
      const url = tokenizer({ css: input.slice(t.start) }).nextToken();
      if (url[0] === TokenType.URL || url[0] === TokenType.BadURL) {
        const end = t.start + url[3] + 1; // CSSTools reports inclusive token ends.
        tokens.push({ type: url[0] === TokenType.URL ? T.Url : T.BadUrl, start: t.start, end });
        while (i + 1 < stream.length && stream[i + 1]!.start < end) i++;
        // A path can contain the start of what the ordinary function scan read as a string/comment.
        if (stream[i]!.end > end) { stream = scan(input, end); i = -1; }
        continue;
      }
    }
    tokens.push(t);
  }
  return tokens;
}

function nameOf(text: string, t: Token) {
  const raw = text.slice(t.start, t.end);
  return { raw, value: ident.decode(scalars(raw)), start: t.start, end: t.end };
}

export function wholeIdentifier(text: string) {
  const tokens = cssTokens(text);
  return tokens.length === 1 && tokens[0]!.type === T.Ident ? nameOf(text, tokens[0]!) : undefined;
}

/** Index once per parser input. A declaration may end inside its last token rather than after it. */
export function indexDeclarationSource(text: string) {
  const tokens = cssTokens(text);
  const lowerBound = (offset: number) => {
    let low = 0, high = tokens.length;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (tokens[mid]!.start < offset) low = mid + 1; else high = mid;
    }
    return low;
  };
  return (start: number, stop: number) => {
    const from = lowerBound(start), until = lowerBound(stop);
    const last = tokens[until - 1];
    const end = last && !trivia(last) ? Math.max(stop, last.end) : stop;
    let colon = from;
    while (colon < until && tokens[colon]!.type !== T.Colon) colon++;
    const head = tokens[from];
    const name = head?.start === start && head.type === T.Ident && colon < until &&
      tokens.slice(from + 1, colon).every(trivia) ? nameOf(text, head) : undefined;
    return { name, end, value: colon < until ? text.slice(tokens[colon]!.end, last?.type === T.Semicolon ? last.start : end) : undefined };
  };
}

const nameLike = new Set([T.Ident, T.Dimension, T.Hash, T.AtKeyword]);
const closes = new Map([[T.Function, T.RightParenthesis], [T.LeftParenthesis, T.RightParenthesis],
  [T.LeftSquareBracket, T.RightSquareBracket], [T.LeftCurlyBracket, T.RightCurlyBracket]]);

// CSSTree's packed TokenStream has 24-bit offsets. Pair callback tokens instead: no input-size cap or recursive walk.
function componentList(text: string) {
  const tokens = cssTokens(text), after = new Map<number, number>(), stack: number[] = [];
  for (const [i, t] of tokens.entries()) {
    if (closes.has(t.type)) stack.push(i);
    else if (stack.length && t.type === closes.get(tokens[stack[stack.length - 1]!]!.type)) after.set(stack.pop()!, i + 1);
  }
  for (const i of stack) after.set(i, tokens.length);
  return { tokens, after };
}

/** Remove only a trailing, top-level ! + important. The rest is sliced from this input, never decoded and reprinted. */
function valueSyntax(text: string, custom: boolean) {
  const { tokens, after } = componentList(text);
  let first: number | undefined, end = 0, beforeBang: number | undefined, priority: number | undefined;
  let last: Token | undefined, protect = false;
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i]!;
    i = after.get(i) ?? i + 1;
    if (t.type === T.WhiteSpace) continue;
    if (t.type === T.Comment) { if (protect) end = t.end; continue; }
    first ??= t.start;
    priority = beforeBang !== undefined && t.type === T.Ident && asciiLowercase(nameOf(text, t).value) === 'important' ? beforeBang : undefined;
    beforeBang = t.type === T.Delim && text[t.start] === '!' ? end : undefined;
    last = tokens[i - 1]!;
    end = last.end;
    // A comment can protect terminal token whitespace from var() substitution. Formatting whitespace is its own token.
    protect = custom && text[end - 2] === '\\' && /[ \t]/.test(text[end - 1]!);
  }
  let value = text.slice(first ?? end, priority ?? end);
  // Before the generated semicolon a final hex escape needs no terminator. Never strip an escaped blank or an internal separator.
  if (priority === undefined && last?.end === end && nameLike.has(last.type)) {
    value = value.replace(/(?<=[a-f\d])(?:\r\n|[ \t\f\r\n])$/i, '');
  }
  return { value, important: priority !== undefined };
}

/** PostCSS may elide comments, but comment-like bytes inside a token (notably a bad-url) are data. */
export function declarationValue(original: string | undefined, normalized: string, custom: boolean) {
  const parsed = valueSyntax(normalized, custom);
  if (original === undefined || original === normalized) return parsed;
  const exact = valueSyntax(original, custom);
  if (exact.important !== parsed.important || exact.value.includes('\\')) return exact;
  if (exact.value !== parsed.value && exact.value.includes('/*')) {
    const significant = (text: string) => cssTokens(text).filter(t => !trivia(t));
    const a = significant(exact.value), b = significant(parsed.value);
    if (a.length !== b.length || a.some((t, i) => t.type !== b[i]!.type ||
        exact.value.slice(t.start, t.end) !== parsed.value.slice(b[i]!.start, b[i]!.end))) return exact;
  }
  return parsed;
}

type CssWord = { value: string; quoted: boolean };
/** Replace only top-level identifier/string tokens; keep other text and the original quote style. */
export function rewriteCssWords(text: string, replace: (word: CssWord) => string | undefined) {
  const { tokens, after } = componentList(text);
  let output = '', offset = 0;
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i]!;
    i = after.get(i) ?? i + 1;
    if (t.type !== T.String && t.type !== T.Ident) continue;
    const raw = text.slice(t.start, t.end), quoted = t.type === T.String;
    const value = (quoted ? string : ident).decode(scalars(raw));
    const next = replace({ value, quoted });
    if (next === undefined) continue;
    output += text.slice(offset, t.start) + (quoted ? serializeString(next, raw[0] === "'") : serializeIdentifier(next));
    offset = t.end;
  }
  return offset ? output + text.slice(offset) : text;
}

function staticUrl(text: string): string | undefined {
  let invalid = false;
  const tokens = tokenizeUrl({ css: text }, { onParseError() { invalid = true; } })
    .filter(t => t[0] !== TokenType.EOF && !isTokenWhiteSpaceOrComment(t));
  if (invalid) return undefined;
  const [first, arg, end] = tokens;
  if (first?.[0] === TokenType.URL && tokens.length === 1) return first[4].value;
  if (first?.[0] === TokenType.Function && asciiLowercase(first[4].value) === 'url' && arg?.[0] === TokenType.String &&
    end?.[0] === TokenType.CloseParen && tokens.length === 3) return arg[4].value;
  return undefined;
}

/** Opening parenthesis → exclusive end of a complete unquoted URL. EOF recovery is not a closing delimiter. */
export function unquotedUrlEnds(text: string): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  for (const t of cssTokens(text)) {
    if (t.type === T.Url && staticUrl(text.slice(t.start, t.end)) !== undefined) {
      ends.set(text.indexOf('(', t.start), t.end);
    }
  }
  return ends;
}

/** Only a whole static URL or a string at the start of an image-set candidate is an asset reference. */
export function assetOccurrences(text: string) {
  const { tokens, after } = componentList(text);
  const urls: { url: string; start: number; end: number }[] = [];
  const levels = [{ end: tokens.length, imageSet: false, candidate: false }];
  for (let i = 0; i < tokens.length; i++) {
    while (levels[levels.length - 1]!.end <= i) levels.pop();
    const level = levels[levels.length - 1]!, t = tokens[i]!;
    if (trivia(t)) continue;
    const raw = text.slice(t.start, t.end);
    const name = t.type === T.Function ? asciiLowercase(ident.decode(scalars(raw.slice(0, -1)))) : undefined;
    let url: string | undefined, end = t.end;
    const next = after.get(i);
    if (name === 'url' || t.type === T.Url) {
      if (next !== undefined) { i = next - 1; end = tokens[i]!.end; }
      url = staticUrl(text.slice(t.start, end));
    } else if (level.candidate && t.type === T.String) {
      url = string.decode(scalars(raw));
    } else if (next !== undefined) {
      const imageSet = name === 'image-set' || name === '-webkit-image-set';
      levels.push({ end: next, imageSet, candidate: imageSet });
    }
    level.candidate = level.imageSet && t.type === T.Comma;
    if (url) urls.push({ url, start: t.start, end });
  }
  return urls;
}
