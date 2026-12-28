import postcss, { CssSyntaxError } from 'postcss';
import PreviousMap from 'postcss/lib/previous-map';
import type { ParsedStylesheet } from '../application/css-parser-port.js';
import type { SourceSpan } from '../domain/parsed-stylesheet.js';
import type { GssDiagnostic, GssSourceRange } from '../public-types.js';
import { parseCss } from './parse-css.js';

function parseFailure(diagnostic: GssDiagnostic): ParsedStylesheet {
  return {
    rules: [],
    globalRules: [],
    rawAtRules: [],
    declaredLayers: [],
    externalClassNames: [],
    resources: [],
    diagnostics: [diagnostic]
  };
}

export function syntaxFailure(id: string, range?: GssSourceRange): ParsedStylesheet {
  return parseFailure({
    code: 'GSS1001',
    severity: 'error',
    phase: 'parse',
    message: 'Invalid CSS syntax.',
    id,
    ...(range ? { range } : {})
  });
}

export function unsupportedAtRule(
  { sourceId, start }: SourceSpan,
  name: string,
  rawLength: number
): ParsedStylesheet {
  return parseFailure({
    code: 'GSS1002',
    severity: 'error',
    phase: 'parse',
    message: `Unsupported at-rule @${name} here. Check its spelling and placement, or request GSS support.`,
    id: sourceId,
    range: { start, end: start + 1 + rawLength }
  });
}

export function paddedFontNameFailure(id: string, range: GssSourceRange): ParsedStylesheet {
  return parseFailure({
    code: 'GSS1003',
    severity: 'error',
    phase: 'parse',
    message:
      'Remove leading or trailing spaces (U+0020) from the font name. Internal spaces are allowed.',
    id,
    range
  });
}

export function syntaxErrorRange(
  error: CssSyntaxError,
  source: string
): GssSourceRange | undefined {
  const bom = /^[\uFEFF\uFFFE]/.test(source) ? 1 : 0;
  const css = source.slice(bom);
  const input = error.input;
  if (!input || input.source !== css) {
    return undefined;
  }
  const lines = css.split('\n');
  const offset = (line: number | undefined, column: number | undefined): number | undefined => {
    if (
      line === undefined ||
      column === undefined ||
      !Number.isInteger(line) ||
      !Number.isInteger(column) ||
      line < 1 ||
      column < 1
    ) {
      return undefined;
    }
    const text = lines[line - 1];
    if (text === undefined || column > text.length + 1) {
      return undefined;
    }
    const position =
      bom + lines.slice(0, line - 1).reduce((size, part) => size + part.length + 1, 0) + column - 1;
    if (
      /[\uD800-\uDBFF]/.test(source.charAt(position - 1)) &&
      /[\uDC00-\uDFFF]/.test(source.charAt(position))
    ) {
      return undefined;
    }
    return position;
  };
  const start = offset(input.line, input.column);
  if (start === undefined) {
    return undefined;
  }
  const end =
    input.endLine === undefined && input.endColumn === undefined
      ? start
      : offset(input.endLine, input.endColumn);
  return end !== undefined && end >= start ? { start, end } : undefined;
}

function validateInlineSourceMap(source: string): boolean {
  const annotation = new PreviousMap(source, { map: { prev: false } });
  if (!annotation.inline) {
    return false;
  }
  try {
    const map = new PreviousMap(source, {});
    if (!map.text) {
      return false;
    }
    map.consumer();
    return true;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    throw new CssSyntaxError('Invalid inline source map.');
  }
}

export function parseAuthoredStylesheet(id: string, source: string): postcss.Root {
  if (!validateInlineSourceMap(source)) {
    return parseCss(source, id);
  }
  const input = new postcss.Input(source, { from: id });
  const consumer = input.map.consumer();
  const originalPositionFor = consumer.originalPositionFor;
  consumer.originalPositionFor = function (...args) {
    try {
      return originalPositionFor.apply(this, args);
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      throw new CssSyntaxError('Invalid inline source map.');
    }
  };
  return parseCss(input);
}
