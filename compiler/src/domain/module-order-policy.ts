import { compareCodeUnits } from './compare-code-units.js';
import { effectsOfProperty, PROPERTY_EFFECT_SHORTHANDS } from './property-effects.js';
import { effectDirection, propertyWriteRelation } from './property-write-relation.js';

export function propertiesMayOverlapForModuleOrder(left: string, right: string): boolean {
  const relation = propertyWriteRelation(left, right);
  // Before admission the planner keeps same-name unknown occurrences together.
  return relation === 'unknown' ? left === right : relation !== 'disjoint';
}

/** Within one semantic height, logical writes precede physical writes; unrelated effects cannot compete. */
export function propertyOrderPriority(property: string): number {
  return effectsOfProperty(property).some(effect => effectDirection(effect) === 'logical') ? 0 : 1;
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
  const effects = effectsOfProperty(property);
  const containers = PROPERTY_EFFECT_SHORTHANDS.filter((shorthand) => {
    const container = effectsOfProperty(shorthand);
    return propertyOrderPriority(shorthand) === propertyOrderPriority(property) &&
      container.length > effects.length && effects.every((effect) => container.includes(effect));
  });
  const depth = containers.reduce((maximum, shorthand) => Math.max(maximum, renderDepth(shorthand) + 1), 0);
  renderDepths.set(property, depth);
  return depth;
}

/** A total key avoids cycles from mixing pairwise containment with lexical fallbacks. */
export function comparePropertyRenderOrder(left: string, right: string): number {
  return propertyOrderPriority(left) - propertyOrderPriority(right) ||
    renderDepth(left) - renderDepth(right) || compareCodeUnits(left, right);
}
