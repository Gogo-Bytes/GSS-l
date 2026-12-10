import { compareCodeUnits } from './compare-code-units.js';
import { effectsOfProperty, PROPERTY_EFFECT_SHORTHANDS } from './property-effects.js';
import { effectDirection, propertyWriteRelation } from './property-write-relation.js';
import { localEffectKeys } from './atomization-writes.js';

export function propertiesMayOverlapForModuleOrder(left: string, right: string): boolean {
  const relation = propertyWriteRelation(left, right);
  if (relation !== 'unknown') {
    return relation !== 'disjoint';
  }
  if (left.startsWith('--') || right.startsWith('--')) {
    return left === right;
  }
  return left === right || left.startsWith(`${right}-`) || right.startsWith(`${left}-`);
}

export function admittedPropertiesMayOverlap(left: string, right: string): boolean {
  return propertiesMayOverlapForModuleOrder(left, right);
}

function priorityOfEffects(property: string, effects: readonly string[]): number {
  if (property === 'all') return -1;
  return effects.some((effect) => effectDirection(effect) === 'logical') ? 0 : 1;
}

/** Within one semantic height: `all` (-1) < logical writes (0) < physical writes (1). */
export function propertyOrderPriority(property: string): number {
  return priorityOfEffects(property, effectsOfProperty(property));
}

export function isPropertyOrderReuseBarrier(property: string): boolean {
  if (property === 'all') return true;
  return effectsOfProperty(property).some((effect) => effectDirection(effect) !== undefined);
}

export function isPhysicalSingleEffectLonghand(property: string): boolean {
  const effects = effectsOfProperty(property);
  return effectDirection(property) === 'physical' && effects.length === 1 && effects[0] === property;
}

const renderDepths = new Map<string, number>();

function renderDepth(property: string): number {
  if (property === 'all') return -1;
  const cached = renderDepths.get(property);
  if (cached !== undefined) return cached;
  const effects = localEffectKeys(property);
  const myPriority = priorityOfEffects(property, effects);
  const containers = PROPERTY_EFFECT_SHORTHANDS.filter((shorthand) => {
    const container = localEffectKeys(shorthand);
    return (
      priorityOfEffects(shorthand, container) === myPriority &&
      container.length > effects.length &&
      effects.every((effect) => container.includes(effect))
    );
  });
  const depth = containers.reduce(
    (maximum, shorthand) => Math.max(maximum, renderDepth(shorthand) + 1),
    0
  );
  renderDepths.set(property, depth);
  return depth;
}

export function comparePropertyRenderOrder(left: string, right: string): number {
  const leftEffects = localEffectKeys(left);
  const rightEffects = localEffectKeys(right);
  return (
    priorityOfEffects(left, leftEffects) - priorityOfEffects(right, rightEffects) ||
    renderDepth(left) - renderDepth(right) ||
    compareCodeUnits(left, right)
  );
}
