import { compareCodeUnits } from './compare-code-units.js';
import { effectsOfProperty, PROPERTY_EFFECT_SHORTHANDS } from './property-effects.js';
import { effectDirection, propertyWriteRelation } from './property-write-relation.js';
import { localEffectKeys, writesForAtomization } from './atomization-writes.js';
import type { ParsedStyleRule } from './parsed-stylesheet.js';

export function propertiesMayOverlapForModuleOrder(left: string, right: string): boolean {
  const relation = propertyWriteRelation(left, right);
  // Before admission the planner keeps same-name unknown occurrences together.
  return relation === 'unknown' ? left === right : relation !== 'disjoint';
}

/** Before admission, a write not registered for its selector is opaque except to the same name. */
export function admittedPropertiesMayOverlap(left: string, right: string, leftRule?: ParsedStyleRule, rightRule?: ParsedStyleRule): boolean {
  return left === right || (!!writesForAtomization(left, leftRule) && !!writesForAtomization(right, rightRule) &&
    propertiesMayOverlapForModuleOrder(left, right));
}

const priority = (effects: readonly string[]) => effects.some(effect => effectDirection(effect) === 'logical') ? 0 : 1;

/** Within one semantic height, logical writes precede physical writes; unrelated effects cannot compete. */
export function propertyOrderPriority(property: string): number {
  return priority(effectsOfProperty(property));
}

export function isPropertyOrderReuseBarrier(property: string): boolean {
  return effectsOfProperty(property).some(effect => effectDirection(effect) !== undefined);
}

/** Only an exact physical longhand may relax the directional reuse barrier.
 * Callers must also prove that the full competing family has this one property. */
export function isPhysicalSingleEffectLonghand(property: string): boolean {
  const effects = effectsOfProperty(property);
  return effectDirection(property) === 'physical' && effects.length === 1 && effects[0] === property;
}

const renderDepths = new Map<string, number>();
function renderDepth(property: string): number {
  const cached = renderDepths.get(property);
  if (cached !== undefined) return cached;
  const effects = localEffectKeys(property);
  const containers = PROPERTY_EFFECT_SHORTHANDS.filter((shorthand) => {
    const container = localEffectKeys(shorthand);
    return priority(container) === priority(effects) &&
      container.length > effects.length && effects.every((effect) => container.includes(effect));
  });
  const depth = containers.reduce((maximum, shorthand) => Math.max(maximum, renderDepth(shorthand) + 1), 0);
  renderDepths.set(property, depth);
  return depth;
}

/** The final, selector-independent tie key must not reorder old atoms for an external-only admission. */
export function comparePropertyRenderOrder(left: string, right: string): number {
  return priority(localEffectKeys(left)) - priority(localEffectKeys(right)) ||
    renderDepth(left) - renderDepth(right) || compareCodeUnits(left, right);
}
