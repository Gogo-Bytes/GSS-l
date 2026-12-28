import {
  isTokenWhiteSpaceOrComment,
  tokenize,
  TokenType,
  type CSSToken
} from '@csstools/css-tokenizer';

export const cssToken = {
  WhiteSpace: TokenType.Whitespace,
  Comment: TokenType.Comment,
  Ident: TokenType.Ident,
  Function: TokenType.Function,
  String: TokenType.String,
  Delim: TokenType.Delim,
  Number: TokenType.Number,
  Percentage: TokenType.Percentage,
  Dimension: TokenType.Dimension,
  Comma: TokenType.Comma,
  CloseParen: TokenType.CloseParen
} as const;

export type CssToken = {
  type: TokenType;
  start: number;
  end: number;
  raw: CSSToken;
};

export function asciiLowercase(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function trimCssWhitespace(text: string): string {
  return text.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
}

/** W3C CSSOM §2.1 serialize an identifier. */
export function serializeIdentifier(value: string): string {
  if (value.length === 0) {
    return '';
  }
  if (value === '-') {
    return '\\-';
  }
  let result = '';
  const codeUnits = Array.from(value);
  for (let i = 0; i < codeUnits.length; i += 1) {
    result += serializeIdentifierUnit(codeUnits[i]!, i, codeUnits[0]);
  }
  return result;
}

function serializeIdentifierUnit(ch: string, index: number, firstChar: string | undefined): string {
  const cp = ch.codePointAt(0)!;
  if (cp === 0) {
    return '\uFFFD';
  }
  if ((cp >= 0x01 && cp <= 0x1f) || cp === 0x7f) {
    return `\\${cp.toString(16)} `;
  }
  const isDigit = cp >= 0x30 && cp <= 0x39;
  if (isDigit && (index === 0 || (index === 1 && firstChar === '-'))) {
    return `\\${cp.toString(16)} `;
  }
  const isAsciiIdent =
    cp >= 0x80 ||
    cp === 0x2d ||
    cp === 0x5f ||
    isDigit ||
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a);
  return isAsciiIdent ? ch : `\\${ch}`;
}

/** W3C CSSOM §2.1 serialize a string. */
export function serializeString(value: string): string {
  let result = '"';
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0) {
      result += '\uFFFD';
    } else if ((cp >= 0x01 && cp <= 0x1f) || cp === 0x7f) {
      result += `\\${cp.toString(16)} `;
    } else if (ch === '"' || ch === '\\') {
      result += `\\${ch}`;
    } else {
      result += ch;
    }
  }
  return `${result}"`;
}

// CSS Syntax §3.3 replaces NULL and lone surrogates with U+FFFD without shifting UTF-16 indices.
function normalizeScalars(text: string): string {
  return text.replace(/[\0\p{Surrogate}]/gu, '\uFFFD');
}

export function isTrivia(token: CssToken): boolean {
  return token.type === TokenType.Whitespace || token.type === TokenType.Comment;
}

function decodeCssEscapes(raw: string, isString = false): string {
  let out = '';
  for (let i = 0; i < raw.length;) {
    const ch = raw[i]!;
    if (ch !== '\\') {
      out += ch;
      i += 1;
      continue;
    }
    if (i + 1 >= raw.length) {
      out += '\uFFFD';
      break;
    }
    const next = raw[i + 1]!;
    if (next === '\r' || next === '\n' || next === '\f') {
      if (isString) {
        i += next === '\r' && raw[i + 2] === '\n' ? 3 : 2;
        continue;
      }
      out += '\\' + next;
      i += 2;
      continue;
    }
    const hexMatch = /^[0-9a-fA-F]{1,6}/.exec(raw.slice(i + 1));
    if (hexMatch) {
      const consumed = consumeHexEscape(raw, i, hexMatch[0]);
      out += consumed.char;
      i = consumed.nextIndex;
      continue;
    }
    const cp = raw.codePointAt(i + 1)!;
    const step = cp > 0xffff ? 2 : 1;
    out += raw.slice(i + 1, i + 1 + step);
    i += 1 + step;
  }
  return out;
}

function consumeHexEscape(
  raw: string,
  backslashIndex: number,
  hex: string
): { char: string; nextIndex: number } {
  const cp = Number.parseInt(hex, 16);
  const char =
    cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)
      ? '\uFFFD'
      : String.fromCodePoint(cp);
  let nextIndex = backslashIndex + 1 + hex.length;
  if (raw[nextIndex] === '\r' && raw[nextIndex + 1] === '\n') {
    nextIndex += 2;
  } else if (/^[ \t\n\r\f]$/.test(raw[nextIndex] ?? '')) {
    nextIndex += 1;
  }
  return { char, nextIndex };
}

/**
 * Tokenize CSS text in original UTF-16 coordinates (exclusive end).
 * Browsers (Chromium, Firefox, WebKit), PostCSS, LightningCSS and W3C CSSOM §2.1 treat all
 * non-ASCII code points (`>= U+0080`, including `U+00A0`) as identifier code points.
 */
export function cssTokens(text: string): CssToken[] {
  const safeInput = normalizeScalars(text);
  const tokenizerInput = safeInput.replace(/[\u0080-\u{10ffff}]/gu, (ch) =>
    ch.length === 2 ? '😀' : '\u00e9'
  );
  const rawTokens = tokenize({ css: tokenizerInput });
  const result: CssToken[] = [];
  for (const raw of rawTokens) {
    if (raw[0] === TokenType.EOF) {
      break;
    }
    result.push({
      type: raw[0],
      start: raw[2],
      end: raw[3] + 1,
      raw
    });
  }
  return result;
}

function decodeIdentToken(text: string, token: CssToken) {
  const raw = text.slice(token.start, token.end);
  const safeSlice = normalizeScalars(raw);
  const value =
    token.type === TokenType.Ident
      ? decodeCssEscapes(safeSlice, false)
      : token.type === TokenType.Function
        ? decodeCssEscapes(safeSlice.slice(0, -1), false)
        : safeSlice;
  return { raw, value, start: token.start, end: token.end };
}

// Selector parsers can report the fractional part of a number as a class
// inside a functional pseudo. An escaped leading digit still forms an ident.
export function isClassSelector(text: string): boolean {
  const [dot, name, extra] = cssTokens(trimCssWhitespace(text));
  return (
    dot?.type === cssToken.Delim && dot.raw[1] === '.' && name?.type === cssToken.Ident && !extra
  );
}

export function wholeIdentifier(text: string) {
  const tokens = cssTokens(text);
  if (tokens.length !== 1 || tokens[0]!.type !== TokenType.Ident) {
    return undefined;
  }
  return decodeIdentToken(text, tokens[0]!);
}

export function isViewTransitionPseudo(value: string): boolean {
  if (!value.startsWith('::')) {
    return false;
  }
  const name = value.slice(2);
  const decoded = name.includes('\\') ? wholeIdentifier(name)?.value : name;
  return asciiLowercase(decoded ?? '').startsWith('view-transition-');
}

const RESERVED_IDENTS = new Set([
  'default',
  'initial',
  'inherit',
  'unset',
  'revert',
  'revert-layer'
]);
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'cursive',
  'fantasy',
  'monospace',
  'system-ui',
  'math'
]);

function singleSignificantToken(text: string): CssToken | undefined {
  const [token, extra] = cssTokens(text).filter((entry) => !isTrivia(entry));
  return extra ? undefined : token;
}

function decodeStringValue(text: string, token: CssToken): string {
  return decodeCssEscapes(normalizeScalars(text.slice(token.start + 1, token.end - 1)), true);
}

export function keyframesName(text: string): string | undefined {
  const token = singleSignificantToken(text);
  if (token?.type === TokenType.Ident) {
    const { value } = decodeIdentToken(text, token);
    const keyword = asciiLowercase(value);
    return keyword === 'none' || RESERVED_IDENTS.has(keyword) ? undefined : value;
  }
  return token?.type === TokenType.String ? decodeStringValue(text, token) : undefined;
}

export function fontFamilyName(text: string): string | undefined {
  const tokens = cssTokens(text).filter((entry) => !isTrivia(entry));
  if (tokens.length === 1 && tokens[0]!.type === TokenType.String) {
    return decodeStringValue(text, tokens[0]!);
  }
  if (!tokens.length || tokens.some((token) => token.type !== TokenType.Ident)) {
    return undefined;
  }
  const name = tokens.map((token) => decodeIdentToken(text, token).value).join(' ');
  const keyword = asciiLowercase(name);
  return RESERVED_IDENTS.has(keyword) || GENERIC_FAMILIES.has(keyword) ? undefined : name;
}

export function customPropertyIdentifier(text: string): string | undefined {
  const name = singleSignificantToken(text);
  if (name?.type !== TokenType.Ident) {
    return undefined;
  }
  const { value } = decodeIdentToken(text, name);
  return value.startsWith('--') && value.length > 2 ? value : undefined;
}

/** Index declaration token boundaries once per stylesheet input. */
export function indexDeclarationSource(text: string) {
  const tokens = cssTokens(text);
  const lowerBound = (offset: number): number => {
    let low = 0;
    let high = tokens.length;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (tokens[mid]!.start < offset) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low;
  };

  return (start: number, stop: number) => {
    const from = lowerBound(start);
    const until = lowerBound(stop);
    const last = tokens[until - 1];
    const end = last && !isTrivia(last) ? Math.max(stop, last.end) : stop;
    let colon = from;
    while (colon < until && tokens[colon]!.type !== TokenType.Colon) {
      colon += 1;
    }
    const head = tokens[from];
    const validName =
      head?.start === start &&
      head.type === TokenType.Ident &&
      colon < until &&
      tokens.slice(from + 1, colon).every(isTrivia);

    const name = validName ? decodeIdentToken(text, head) : undefined;
    const valueEnd = last?.type === TokenType.Semicolon ? last.start : end;
    const valueStart = colon < until ? tokens[colon]!.end : undefined;
    const value = valueStart === undefined ? undefined : text.slice(valueStart, valueEnd);
    return { name, end, value, valueStart };
  };
}

const nameLikeTokens = new Set<TokenType>([
  TokenType.Ident,
  TokenType.Dimension,
  TokenType.Hash,
  TokenType.AtKeyword
]);

const matchingClose = new Map<TokenType, TokenType>([
  [TokenType.Function, TokenType.CloseParen],
  [TokenType.OpenParen, TokenType.CloseParen],
  [TokenType.OpenSquare, TokenType.CloseSquare],
  [TokenType.OpenCurly, TokenType.CloseCurly]
]);

export function pairComponentBlocks(text: string) {
  const tokens = cssTokens(text);
  const after = new Map<number, number>();
  const stack: number[] = [];
  for (const [index, token] of tokens.entries()) {
    if (matchingClose.has(token.type)) {
      stack.push(index);
    } else if (stack.length > 0) {
      const openIndex = stack[stack.length - 1]!;
      if (token.type === matchingClose.get(tokens[openIndex]!.type)) {
        after.set(stack.pop()!, index + 1);
      }
    }
  }
  for (const unclosedIndex of stack) {
    after.set(unclosedIndex, tokens.length);
  }
  return { tokens, after };
}

/** Only the outer parenthesized lists in an @scope prelude are selectors. */
export function mapScopeSelectors(
  query: string,
  render: (selector: string, isStart: boolean) => string
): string {
  const { tokens, after } = pairComponentBlocks(query);
  const first = tokens.findIndex((token) => !isTrivia(token));
  let result = '';
  let offset = 0;
  for (let i = 0; i < tokens.length;) {
    const open = tokens[i]!;
    const next = after.get(i) ?? i + 1;
    const close = tokens[next - 1]!;
    if (open.type === TokenType.OpenParen && close.type === TokenType.CloseParen) {
      result +=
        query.slice(offset, open.end) + render(query.slice(open.end, close.start), i === first);
      offset = close.start;
    }
    i = next;
  }
  return result + query.slice(offset);
}

/** Extract top-level `!important` while keeping authored value spelling intact. */
function parseValuePriority(text: string, isCustomProperty: boolean) {
  const { tokens, after } = pairComponentBlocks(text);
  let first: number | undefined;
  let end = 0;
  let beforeBang: number | undefined;
  let priorityStart: number | undefined;
  let last: CssToken | undefined;
  let protectTrailingComment = false;

  for (let index = 0; index < tokens.length;) {
    const token = tokens[index]!;
    index = after.get(index) ?? index + 1;
    if (token.type === TokenType.Whitespace) {
      continue;
    }
    if (token.type === TokenType.Comment) {
      if (protectTrailingComment) {
        end = token.end;
      }
      continue;
    }
    first ??= token.start;
    priorityStart = isImportantToken(text, token, beforeBang) ? beforeBang : undefined;
    beforeBang = token.type === TokenType.Delim && text[token.start] === '!' ? end : undefined;
    last = tokens[index - 1]!;
    end = last.end;
    protectTrailingComment =
      isCustomProperty && text[end - 2] === '\\' && /[ \t]/.test(text[end - 1]!);
  }

  let value = text.slice(first ?? end, priorityStart ?? end);
  if (priorityStart === undefined && last?.end === end && nameLikeTokens.has(last.type)) {
    value = value.replace(/(?<=[a-f\d])(?:\r\n|[ \t\f\r\n])$/i, '');
  }
  return { value, important: priorityStart !== undefined };
}

function isImportantToken(text: string, token: CssToken, beforeBang: number | undefined): boolean {
  return (
    beforeBang !== undefined &&
    token.type === TokenType.Ident &&
    asciiLowercase(decodeIdentToken(text, token).value) === 'important'
  );
}

export function declarationValue(
  original: string | undefined,
  normalized: string,
  isCustomProperty: boolean
) {
  const parsed = parseValuePriority(normalized, isCustomProperty);
  if (original === undefined || original === normalized) {
    return parsed;
  }
  const exact = parseValuePriority(original, isCustomProperty);
  if (exact.important !== parsed.important || exact.value.includes('\\')) {
    return exact;
  }
  if (exact.value !== parsed.value && exact.value.includes('/*')) {
    if (isCustomProperty) {
      return exact;
    }
    const significant = (text: string) => cssTokens(text).filter((token) => !isTrivia(token));
    const left = significant(exact.value);
    const right = significant(parsed.value);
    const differs =
      left.length !== right.length ||
      left.some(
        (token, i) =>
          token.type !== right[i]!.type ||
          exact.value.slice(token.start, token.end) !==
            parsed.value.slice(right[i]!.start, right[i]!.end)
      );
    if (differs) {
      return exact;
    }
  }
  return parsed;
}

function styleFunctionSpans(text: string): [number, number][] {
  const { tokens, after } = pairComponentBlocks(text);
  const spans: [number, number][] = [];
  for (let i = 0; i < tokens.length;) {
    const token = tokens[i]!;
    const isStyle =
      token.type === TokenType.Function &&
      asciiLowercase(decodeIdentToken(text, token).value) === 'style';
    if (isStyle) {
      const next = after.get(i) ?? i + 1;
      spans.push([token.start, tokens[next - 1]!.end]);
      i = next;
    } else {
      i += 1;
    }
  }
  return spans;
}

export function containerConditionQuery(raw: string | undefined, normalized: string): string {
  if (raw === undefined || raw === normalized || !raw.includes('/*')) {
    return normalized;
  }
  const rawSpans = styleFunctionSpans(raw);
  const normSpans = styleFunctionSpans(normalized);
  if (rawSpans.length !== normSpans.length) {
    return raw;
  }
  let result = '';
  let offset = 0;
  for (const [i, [start, end]] of normSpans.entries()) {
    result += normalized.slice(offset, start) + raw.slice(...rawSpans[i]!);
    offset = end;
  }
  return result + normalized.slice(offset);
}

function parseStaticUrlSlice(text: string): string | undefined {
  let hasParseError = false;
  const tokens = tokenize(
    { css: normalizeScalars(text) },
    {
      onParseError() {
        hasParseError = true;
      }
    }
  ).filter((token) => token[0] !== TokenType.EOF && !isTokenWhiteSpaceOrComment(token));
  if (hasParseError) {
    return undefined;
  }

  const [first, argument, close] = tokens;
  if (first?.[0] === TokenType.URL && tokens.length === 1) {
    return first[4].value;
  }
  if (
    first?.[0] === TokenType.Function &&
    asciiLowercase(first[4].value) === 'url' &&
    argument?.[0] === TokenType.String &&
    close?.[0] === TokenType.CloseParen &&
    tokens.length === 3
  ) {
    return argument[4].value;
  }
  return undefined;
}

export function cssTokenBoundaries(text: string) {
  const urls = new Map<number, number>();
  const atKeywords = new Map<number, number>();
  for (const token of cssTokens(text)) {
    if (
      token.type === TokenType.URL &&
      parseStaticUrlSlice(text.slice(token.start, token.end)) !== undefined
    ) {
      urls.set(text.indexOf('(', token.start), token.end);
    }
    if (token.type === TokenType.AtKeyword) {
      atKeywords.set(token.start, token.end);
    }
  }
  return { urls, atKeywords };
}

/** The first component after @import is the only URL, even with supports() and media conditions. */
export function importReference(text: string) {
  const { tokens, after } = pairComponentBlocks(text);
  const index = tokens.findIndex((token, i) => i > 0 && !isTrivia(token));
  const token = tokens[index];
  if (!token) {
    return undefined;
  }
  const start = token.start;
  const end = tokens[(after.get(index) ?? index + 1) - 1]!.end;
  const value = text.slice(start, end);
  const url =
    token.type === TokenType.String ? decodeStringValue(text, token) : parseStaticUrlSlice(value);
  return url ? { url, start, end } : undefined;
}

export function assetOccurrences(text: string) {
  const { tokens, after } = pairComponentBlocks(text);
  const urls: { url: string; start: number; end: number }[] = [];
  const levels = [{ end: tokens.length, imageSet: false, candidate: false }];

  for (let index = 0; index < tokens.length; index += 1) {
    while (levels[levels.length - 1]!.end <= index) {
      levels.pop();
    }
    const level = levels[levels.length - 1]!;
    const token = tokens[index]!;
    if (isTrivia(token)) {
      continue;
    }

    const functionName =
      token.type === TokenType.Function
        ? asciiLowercase(decodeIdentToken(text, token).value)
        : undefined;
    let url: string | undefined;
    let end = token.end;
    const blockEnd = after.get(index);

    if (functionName === 'url' || token.type === TokenType.URL) {
      if (blockEnd !== undefined) {
        index = blockEnd - 1;
        end = tokens[index]!.end;
      }
      url = parseStaticUrlSlice(text.slice(token.start, end));
    } else if (level.candidate && token.type === TokenType.String) {
      const strSlice = normalizeScalars(text.slice(token.start, token.end));
      const quote = strSlice[0];
      const inner =
        strSlice.length >= 2 && strSlice.endsWith(quote!)
          ? strSlice.slice(1, -1)
          : strSlice.slice(1);
      url = decodeCssEscapes(inner, true);
    } else if (blockEnd !== undefined) {
      const isImageSet = functionName === 'image-set' || functionName === '-webkit-image-set';
      levels.push({ end: blockEnd, imageSet: isImageSet, candidate: isImageSet });
    }

    level.candidate = level.imageSet && token.type === TokenType.Comma;
    if (url) {
      urls.push({ url, start: token.start, end });
    }
  }
  return urls;
}
