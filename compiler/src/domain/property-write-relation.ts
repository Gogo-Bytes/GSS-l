import { knownPropertyWrites } from './property-effects.js';

const directions = new Map<string, { family: string; side: 'logical' | 'physical' }>();

function directionalFamily(
  family: string,
  physical: readonly string[],
  logical: readonly string[]
): void {
  for (const effect of physical) {
    directions.set(effect, { family, side: 'physical' });
  }
  for (const effect of logical) {
    directions.set(effect, { family, side: 'logical' });
  }
}

const sides = ['top', 'right', 'bottom', 'left'];
for (const family of ['margin', 'padding', 'inset', 'scroll-margin', 'scroll-padding']) {
  directionalFamily(
    family,
    sides.map((side) => (family === 'inset' ? side : `${family}-${side}`)),
    ['inline', 'block'].flatMap((axis) => ['start', 'end'].map((end) => `${family}-${axis}-${end}`))
  );
}
for (const prefix of ['', 'min-', 'max-']) {
  directionalFamily(
    `${prefix}size`,
    [`${prefix}width`, `${prefix}height`],
    [`${prefix}inline-size`, `${prefix}block-size`]
  );
}
for (const aspect of ['width', 'style', 'color']) {
  directionalFamily(
    `border-${aspect}`,
    sides.map((side) => `border-${side}-${aspect}`),
    ['inline', 'block'].flatMap((axis) =>
      ['start', 'end'].map((end) => `border-${axis}-${end}-${aspect}`)
    )
  );
}
directionalFamily(
  'border-radius',
  ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(
    (corner) => `border-${corner}-radius`
  ),
  ['start-start', 'start-end', 'end-start', 'end-end'].map((corner) => `border-${corner}-radius`)
);
directionalFamily(
  'corner-shape',
  ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(
    (corner) => `corner-${corner}-shape`
  ),
  ['start-start', 'start-end', 'end-start', 'end-end'].map((corner) => `corner-${corner}-shape`)
);
for (const family of ['overflow', 'overscroll-behavior']) {
  directionalFamily(
    family,
    ['x', 'y'].map((axis) => `${family}-${axis}`),
    ['inline', 'block'].map((axis) => `${family}-${axis}`)
  );
}

export function effectDirection(effect: string) {
  return directions.get(effect)?.side;
}

export function propertyWriteRelation(
  left: string,
  right: string
): 'shared-write' | 'directional' | 'disjoint' | 'unknown' {
  if (left === right) {
    return 'shared-write';
  }
  // W3C CSS Cascading: `all` resets every standard CSS property except custom properties (`--*`), `direction`, and `unicode-bidi`.
  if (
    left === 'all' &&
    !right.startsWith('--') &&
    right !== 'direction' &&
    right !== 'unicode-bidi'
  ) {
    return 'shared-write';
  }
  if (
    right === 'all' &&
    !left.startsWith('--') &&
    left !== 'direction' &&
    left !== 'unicode-bidi'
  ) {
    return 'shared-write';
  }
  const a = knownPropertyWrites(left);
  const b = knownPropertyWrites(right);
  if (!a || !b) {
    return 'unknown';
  }
  if (a.some((effect) => b.includes(effect))) {
    return 'shared-write';
  }
  for (const effect of a) {
    const direction = directions.get(effect);
    if (
      direction &&
      b.some((other) => {
        const candidate = directions.get(other);
        return candidate?.family === direction.family && candidate.side !== direction.side;
      })
    ) {
      return 'directional';
    }
  }
  return 'disjoint';
}
