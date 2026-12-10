import { knownPropertyWrites } from './property-effects.js';

/** Every CSS property is atomizable in V2; unknown properties write themselves. */
export function writesForAtomization(property: string): readonly string[] {
  return knownPropertyWrites(property) ?? [property];
}

export function localEffectKeys(property: string): readonly string[] {
  return knownPropertyWrites(property) ?? [property];
}
