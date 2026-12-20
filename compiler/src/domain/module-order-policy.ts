import { compareCodeUnits } from './compare-code-units.js';
import {
  effectsOfProperty,
  isRegisteredPropertyEffect,
  PROPERTY_EFFECT_SHORTHANDS
} from './property-effects.js';
import { effectDirection, propertyWriteRelation } from './property-write-relation.js';
import { localEffectKeys } from './atomization-writes.js';

// Engine aliases may compete even when another browser ignores one spelling.
// Use these names for ordering only. Pruning, emitted properties and identities
// must retain both spellings, including the standard fallback.
const orderAliases = new Map<string, string>([
  ['-webkit-border-horizontal-spacing', 'border-spacing'],
  ['-webkit-border-vertical-spacing', 'border-spacing'],
  ['-webkit-mask-position-x', 'mask-position'],
  ['-webkit-mask-position-y', 'mask-position'],
  ['mask-position-x', 'mask-position'],
  ['mask-position-y', 'mask-position'],
  ['-webkit-mask-box-image', 'mask-border'],
  ['-webkit-mask-source-type', 'mask-source-type'],
  ['-webkit-text-decoration-skip', 'text-decoration-skip-ink'],
  ['-webkit-font-smoothing', '-moz-osx-font-smoothing'],
  ['-epub-text-combine', '-webkit-text-combine'],
  ['-epub-writing-mode', 'writing-mode'],
  ['supported-color-schemes', 'color-scheme'],
  ['color-adjust', 'print-color-adjust'],
  ['font-width', 'font-stretch']
]);
for (const side of ['', '-top', '-right', '-bottom', '-left']) {
  orderAliases.set(`scroll-snap-margin${side}`, `scroll-margin${side}`);
}
for (const suffix of ['align', 'direction', 'orient', 'pack', 'ordinal-group', 'flex']) {
  orderAliases.set(`-webkit-box-${suffix}`, `-moz-box-${suffix}`);
}
for (const suffix of ['source', 'slice', 'width', 'outset', 'repeat']) {
  orderAliases.set(`-webkit-mask-box-image-${suffix}`, `mask-border-${suffix}`);
}
for (const position of ['before', 'after', 'inside']) {
  orderAliases.set(`page-break-${position}`, `break-${position}`);
  orderAliases.set(`-webkit-column-break-${position}`, `break-${position}`);
}
for (const prefix of ['', 'min-', 'max-']) {
  orderAliases.set(`-webkit-${prefix}logical-width`, `${prefix}inline-size`);
  orderAliases.set(`-webkit-${prefix}logical-height`, `${prefix}block-size`);
}
for (const property of [
  'app-region',
  'column-fill',
  'column-span',
  'perspective-origin-x',
  'perspective-origin-y',
  'transform-origin-x',
  'transform-origin-y',
  'transform-origin-z',
  'text-underline-position',
  'writing-mode',
  'hyphenate-character',
  'shape-image-threshold',
  'shape-margin',
  'shape-outside'
]) {
  orderAliases.set(`-webkit-${property}`, property);
}
for (const [legacy, side] of [
  ['before', 'block-start'],
  ['after', 'block-end'],
  ['start', 'inline-start'],
  ['end', 'inline-end']
]) {
  const prefixes = legacy === 'start' || legacy === 'end' ? ['-moz-', '-webkit-'] : ['-webkit-'];
  for (const prefix of prefixes) {
    for (const box of ['margin', 'padding', 'border']) {
      orderAliases.set(`${prefix}${box}-${legacy}`, `${box}-${side}`);
    }
    for (const aspect of ['width', 'style', 'color']) {
      orderAliases.set(`${prefix}border-${legacy}-${aspect}`, `border-${side}-${aspect}`);
    }
  }
}

function orderProperty(property: string): string {
  const alias = orderAliases.get(property);
  if (alias) {
    return alias;
  }
  const standard = property.replace(/^-(?:webkit|moz|epub)-/, '');
  return standard !== property && !standard.startsWith('-') && isRegisteredPropertyEffect(standard)
    ? standard
    : property;
}

export function propertiesMayOverlapForModuleOrder(left: string, right: string): boolean {
  left = orderProperty(left);
  right = orderProperty(right);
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
  if (property === 'all') {
    return -1;
  }
  return effects.some((effect) => effectDirection(effect) === 'logical') ? 0 : 1;
}

/** Within a property competition group: `all` (-1) < logical writes (0) < physical writes (1). */
export function propertyOrderPriority(property: string): number {
  const key = orderProperty(property);
  return priorityOfEffects(key, effectsOfProperty(key));
}

export function isPropertyOrderReuseBarrier(property: string): boolean {
  if (property === 'all') {
    return true;
  }
  return effectsOfProperty(orderProperty(property)).some(
    (effect) => effectDirection(effect) !== undefined
  );
}

export function isPhysicalSingleEffectLonghand(property: string): boolean {
  const effects = effectsOfProperty(property);
  return (
    effectDirection(property) === 'physical' && effects.length === 1 && effects[0] === property
  );
}

const renderDepths = new Map<string, number>();

function renderDepth(property: string): number {
  if (property === 'all') {
    return -1;
  }
  const cached = renderDepths.get(property);
  if (cached !== undefined) {
    return cached;
  }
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
