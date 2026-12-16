import { knownPropertyWrites } from './property-effects.js';

/** Every CSS property is atomizable in V2; unknown properties write themselves. */
export function writesForAtomization(property: string): readonly string[] {
  return knownPropertyWrites(property) ?? [property];
}

// The spec lists a blend-mode reset, but engines also ship without it.
// Keep the possible conflict for ordering and only prune definite writes.
const backgroundWrites = writesForAtomization('background').filter(
  (key) => key !== 'background-blend-mode'
);

export function localEffectKeys(property: string): readonly string[] {
  return property === 'background' ? backgroundWrites : writesForAtomization(property);
}
