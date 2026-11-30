import type { ParsedStyleRule } from './parsed-stylesheet.js';
import { knownPropertyWrites } from './property-effects.js';

// These writes may lift a same-node external rejection, not migrate a previously accepted module.
const sameNodeExternalOnly = new Set(['border-inline-start', 'border-inline-end', 'border-block-start', 'border-block-end']);

export function writesForAtomization(property: string, rule?: Pick<ParsedStyleRule, 'externalCondition'>) {
  return rule?.externalCondition === undefined && sameNodeExternalOnly.has(property) ? undefined : knownPropertyWrites(property);
}

/** Local planners still need a name key before admission, including on the ordered fallback path. */
export function localEffectKeys(property: string): readonly string[] {
  return writesForAtomization(property) ?? [property];
}
