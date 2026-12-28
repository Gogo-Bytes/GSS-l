import {
  asciiLowercase,
  cssToken,
  fontFamilyName,
  isTrivia,
  pairComponentBlocks,
  type CssToken
} from './css-syntax.js';

type ComponentIndex = ReturnType<typeof pairComponentBlocks>;

const SIZE_KEYWORDS = new Set([
  'xx-small',
  'x-small',
  'small',
  'medium',
  'large',
  'x-large',
  'xx-large',
  'xxx-large',
  'larger',
  'smaller',
  'math'
]);
const SUBSTITUTIONS = new Set(['var', 'env', 'attr']);
const UNIT_PRESERVING_FUNCTIONS = new Set([
  'calc',
  'min',
  'max',
  'clamp',
  'round',
  'mod',
  'rem',
  'abs',
  'hypot'
]);
const NON_LENGTH_FUNCTIONS = new Set([
  'sign',
  'pow',
  'sqrt',
  'exp',
  'log',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'progress',
  'media-progress',
  'container-progress',
  'sibling-index',
  'sibling-count'
]);

function functionName({ raw }: CssToken): string {
  return raw[0] === cssToken.Function ? asciiLowercase(raw[4].value) : '';
}

function isLengthOrPercentage({ raw }: CssToken): boolean {
  return (
    raw[0] === cssToken.Percentage ||
    (raw[0] === cssToken.Dimension &&
      !['deg', 'grad', 'rad', 'turn'].includes(asciiLowercase(raw[4].unit)))
  );
}

// CSS sums and comparable arguments agree in type. Any known product fixes
// the length exponent, even if a sibling is dynamic. Division subtracts units.
function lengthPower(
  parts: ComponentIndex,
  open: number,
  powers: ReadonlyMap<number, number | undefined>
): number | undefined {
  let power: number | undefined = 0;
  let factor = 1;
  for (const i of literalComponents(parts, open + 1, parts.after.get(open)! - 1)) {
    const token = parts.tokens[i]!;
    const { raw } = token;
    if (['+', '-', ','].includes(raw[1])) {
      if (power !== undefined) {
        return power;
      }
      power = 0;
    } else if (raw[1] === '/') {
      factor = -1;
      continue;
    } else if (
      raw[0] === cssToken.Ident &&
      ['none', 'nearest', 'up', 'down', 'to-zero'].includes(asciiLowercase(raw[4].value))
    ) {
      power = undefined;
    } else if (power !== undefined) {
      const term = parts.after.has(i) ? powers.get(i) : Number(isLengthOrPercentage(token));
      power = term === undefined ? undefined : power + factor * term;
    }
    factor = 1;
  }
  return power;
}

// In `font: calc(...) medium ...`, medium is a family word if calc() is the size.
function canBeSize(parts: ComponentIndex, index: number): boolean {
  const powers = new Map<number, number | undefined>();
  for (let i = parts.after.get(index)! - 1; i >= index; i--) {
    if (!parts.after.has(i)) {
      continue;
    }
    const fn = functionName(parts.tokens[i]!);
    if (NON_LENGTH_FUNCTIONS.has(fn)) {
      powers.set(i, 0);
    } else if (!fn || UNIT_PRESERVING_FUNCTIONS.has(fn)) {
      powers.set(i, lengthPower(parts, i, powers));
    }
  }
  return powers.get(index) !== 0;
}

function shorthandStart(parts: ComponentIndex, group: readonly number[]): number {
  const slash = group.findIndex((i) => parts.tokens[i]!.raw[1] === '/');
  if (slash !== -1) {
    const height = group[slash + 1];
    return height !== undefined && SUBSTITUTIONS.has(functionName(parts.tokens[height]!))
      ? slash + 1
      : slash + 2;
  }
  let start = 0;
  let possibleSize: number | undefined;
  for (const [position, i] of group.entries()) {
    const token = parts.tokens[i]!;
    const { raw } = token;
    if (isLengthOrPercentage(token) || (raw[0] === cssToken.Number && raw[4].value === 0)) {
      return position + 1;
    }
    if (raw[0] === cssToken.Ident && SIZE_KEYWORDS.has(asciiLowercase(raw[4].value))) {
      return possibleSize !== undefined && canBeSize(parts, possibleSize) ? start : position + 1;
    }
    if (token.type === cssToken.Function) {
      if (!SUBSTITUTIONS.has(functionName(token))) {
        start = position + 1;
      }
      possibleSize = i;
    }
  }
  return start;
}

function* literalComponents({ tokens, after }: ComponentIndex, start = 0, end = tokens.length) {
  for (let i = start; i < end;) {
    const index = i;
    const token = tokens[i]!;
    i = after.get(i) ?? i + 1;
    const fn = functionName(token);
    // Only the fallback contributes a literal value. Keep the original offsets
    // even when a family straddles a substitution boundary.
    if (SUBSTITUTIONS.has(fn)) {
      let comma = index + 1;
      while (comma < i && tokens[comma]!.type !== cssToken.Comma) {
        comma = after.get(comma) ?? comma + 1;
      }
      if (comma < i) {
        i = comma + 1;
        continue;
      }
    }
    if (isTrivia(token) || token.type === cssToken.CloseParen) {
      continue;
    }
    if (token.raw[1] === '!') {
      break;
    }
    yield index;
  }
}

function* fontGroups(parts: ComponentIndex, localOnly: boolean) {
  let group: number[] = [];
  for (const index of literalComponents(parts)) {
    const token = parts.tokens[index]!;
    if (localOnly) {
      if (functionName(token) === 'local') {
        yield [...literalComponents(parts, index + 1, parts.after.get(index)! - 1)];
      }
    } else if (token.type === cssToken.Comma) {
      yield group;
      group = [];
    } else {
      group.push(index);
    }
  }
  if (group.length) {
    yield group;
  }
}

function paddedEdge(group: readonly CssToken[]): CssToken | undefined {
  const last = group.at(-1);
  return group.find((token, index) => {
    const { raw } = token;
    if (raw[0] === cssToken.String) {
      return raw[4].value.startsWith(' ') || raw[4].value.endsWith(' ');
    }
    return (
      raw[0] === cssToken.Ident &&
      ((index === 0 && raw[4].value.startsWith(' ')) ||
        (token === last && raw[4].value.endsWith(' ')))
    );
  });
}

export function paddedFontName(text: string, property: 'font' | 'font-family' | 'src') {
  const parts = pairComponentBlocks(text);
  let shorthand = property === 'font';
  for (const indices of fontGroups(parts, property === 'src')) {
    const startIndex = shorthand ? shorthandStart(parts, indices) : 0;
    shorthand = false;
    const group = indices.slice(startIndex).map((i) => parts.tokens[i]!);
    const edge = paddedEdge(group);
    if (edge) {
      const start = group[0]!.start;
      const end = group.at(-1)!.end;
      return fontFamilyName(text.slice(start, end)) === undefined
        ? { start: edge.start, end: edge.end }
        : { start, end };
    }
  }
  return undefined;
}
