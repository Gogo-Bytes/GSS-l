import { knownPropertyWrites } from './property-effects.js';

const sides = ['top', 'right', 'bottom', 'left'] as const;
const pixelLengthOrZero = /^(?:[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)px|[+-]?0(?:\.0+)?)$/i;
const percentage = /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)%$/;
const fontLength = /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:em|rem)$/i;

export function isPixelLengthOrZero(value: string): boolean {
  return pixelLengthOrZero.test(value);
}

/** Reviewed value grammars, not all properties with two or four writes. Components stay unevaluated. */
export function boxValueSyntax(shorthand: string) {
  const match = /^(margin|padding|inset|scroll-margin|scroll-padding)(?:-(inline|block))?$/.exec(shorthand);
  const borderWidth = shorthand === 'border-width';
  if (!match && !borderWidth) return undefined;
  const family = match?.[1];
  const nonnegative = borderWidth || family === 'padding' || family === 'scroll-padding';
  const properties: readonly string[] = match?.[2] ? [`${shorthand}-start`, `${shorthand}-end`] : sides.map(side =>
    borderWidth ? `border-${side}-width` : family === 'inset' ? side : `${shorthand}-${side}`);
  // Split in grammar order, not registry order. An additional reset invalidates this expansion.
  const writes = knownPropertyWrites(shorthand);
  if (writes?.length !== properties.length || !properties.every(property => writes.includes(property))) return undefined;
  const acceptsComponent = (value: string) => (!nonnegative || !value.startsWith('-')) && (
    isPixelLengthOrZero(value) || (!borderWidth && fontLength.test(value)) ||
    (!borderWidth && family !== 'scroll-margin' && percentage.test(value))
  );
  return {
    properties, acceptsComponent,
    distribute(components: readonly string[]) {
      if (!components.length || components.length > properties.length || !components.every(acceptsComponent)) return undefined;
      const [first, second = first, third = first, fourth = second] = components;
      const values = [first, second, third, fourth];
      return properties.map((property, index) => ({ property, value: values[index]! }));
    }
  };
}
