import { webrefFamilies } from './webref-effects.generated.js';

export const PROPERTY_EFFECT_REGISTRY_VERSION = 1;

type PropertyFamily = readonly [shorthand: string, longhands: readonly string[]];

const borderSides = ['top', 'right', 'bottom', 'left'] as const;
const borderAspects = ['width', 'style', 'color'] as const;
const borderLonghands = borderSides.flatMap((side) =>
  borderAspects.map((aspect) => `border-${side}-${aspect}`)
);
const borderImageLonghands = [
  'border-image-source',
  'border-image-slice',
  'border-image-width',
  'border-image-outset',
  'border-image-repeat'
] as const;

const maskBorderLonghands = [
  'mask-border-source',
  'mask-border-slice',
  'mask-border-width',
  'mask-border-outset',
  'mask-border-repeat',
  'mask-border-mode'
] as const;

const families: readonly PropertyFamily[] = [
  ...webrefFamilies,
  ['border', [...borderLonghands, ...borderImageLonghands]],
  ['mask-border', maskBorderLonghands],
  [
    'background',
    [
      'background-image',
      'background-position-x',
      'background-position-y',
      'background-size',
      'background-repeat',
      'background-origin',
      'background-clip',
      'background-attachment',
      'background-color',
      'background-blend-mode'
    ]
  ],
  [
    'offset',
    ['offset-position', 'offset-path', 'offset-distance', 'offset-rotate', 'offset-anchor']
  ],
  ['grid-gap', ['row-gap', 'column-gap']],
  ['grid-row-gap', ['row-gap']],
  ['grid-column-gap', ['column-gap']],
  ['grid-auto-flow', ['grid-auto-flow']],
  ['columns', ['column-width', 'column-count', 'column-height', 'column-wrap']],
  ['corner-top-shape', ['corner-top-left-shape', 'corner-top-right-shape']],
  ['corner-bottom-shape', ['corner-bottom-left-shape', 'corner-bottom-right-shape']],
  ['corner-left-shape', ['corner-top-left-shape', 'corner-bottom-left-shape']],
  ['corner-right-shape', ['corner-top-right-shape', 'corner-bottom-right-shape']],
  ['corner-block-start-shape', ['corner-start-start-shape', 'corner-start-end-shape']],
  ['corner-block-end-shape', ['corner-end-start-shape', 'corner-end-end-shape']],
  ['corner-inline-start-shape', ['corner-start-start-shape', 'corner-end-start-shape']],
  ['corner-inline-end-shape', ['corner-start-end-shape', 'corner-end-end-shape']],
  ['list-style', ['list-style-position', 'list-style-image', 'list-style-type']],
  [
    'text-decoration',
    [
      'text-decoration-line',
      'text-decoration-style',
      'text-decoration-color',
      'text-decoration-thickness'
    ]
  ],
  [
    'font',
    [
      'font-style',
      'font-variant-caps',
      'font-variant-ligatures',
      'font-variant-numeric',
      'font-variant-east-asian',
      'font-variant-alternates',
      'font-variant-position',
      'font-variant-emoji',
      'font-weight',
      'font-stretch',
      'font-size',
      'line-height',
      'font-family',
      'font-size-adjust',
      'font-language-override',
      'font-optical-sizing',
      'font-kerning',
      'font-feature-settings',
      'font-variation-settings'
    ]
  ],
  [
    'font-synthesis',
    [
      'font-synthesis-weight',
      'font-synthesis-style',
      'font-synthesis-small-caps',
      'font-synthesis-position'
    ]
  ],
  [
    'font-variant',
    [
      'font-variant-ligatures',
      'font-variant-caps',
      'font-variant-numeric',
      'font-variant-east-asian',
      'font-variant-alternates',
      'font-variant-position',
      'font-variant-emoji'
    ]
  ],
  ['scroll-timeline', ['scroll-timeline-name', 'scroll-timeline-axis']],
  ['view-timeline', ['view-timeline-name', 'view-timeline-axis', 'view-timeline-inset']],
  ['position-try', ['position-try-order', 'position-try-fallbacks']],
  ['text-box', ['text-box-trim', 'text-box-edge']],
  ['white-space', ['white-space-collapse', 'text-wrap-mode', 'white-space-trim']],
  [
    'animation',
    [
      'animation-name',
      'animation-duration',
      'animation-timing-function',
      'animation-delay',
      'animation-iteration-count',
      'animation-direction',
      'animation-fill-mode',
      'animation-play-state',
      'animation-timeline',
      'animation-range-start',
      'animation-range-end'
    ]
  ],
  [
    'mask',
    [
      'mask-image',
      'mask-mode',
      'mask-position',
      'mask-size',
      'mask-repeat',
      'mask-origin',
      'mask-clip',
      'mask-composite',
      // mask resets the separate mask-border family even though it cannot set those values.
      ...maskBorderLonghands
    ]
  ]
];

export const PROPERTY_EFFECT_SHORTHANDS: readonly string[] = families
  .filter(([, effects]) => effects.length > 1)
  .map(([property]) => property);

function createPropertyEffects(): Readonly<Record<string, readonly string[]>> {
  // Authored CSS property names must never inherit entries from Object.prototype.
  const registry: Record<string, readonly string[]> = Object.create(null);
  for (const [shorthand, longhands] of families) {
    registry[shorthand] = longhands;
    for (const longhand of longhands) {
      registry[longhand] ??= [longhand];
    }
  }
  return Object.freeze(registry);
}

const propertyEffects = createPropertyEffects();

export const PROPERTY_EFFECT_INDEPENDENT_PROPERTIES = [
  'box-shadow',
  'color',
  'content',
  'cursor',
  'display',
  'height',
  'min-height',
  'max-height',
  'width',
  'min-width',
  'max-width',
  'opacity',
  'order',
  'outline-offset',
  'position',
  'transform',
  'translate',
  'rotate',
  'scale',
  'transform-box',
  'transform-origin',
  'object-fit',
  'object-position',
  'table-layout',
  'vertical-align',
  'word-break',
  'overflow-wrap',
  'aspect-ratio',
  'box-sizing',
  'accent-color',
  'filter',
  'backdrop-filter',
  'clip-path',
  'content-visibility',
  'scroll-behavior',
  'pointer-events',
  'user-select',
  'touch-action',
  'will-change',
  'resize',
  'appearance',
  'color-scheme',
  'isolation',
  'mix-blend-mode',
  'box-decoration-break',
  'image-rendering',
  'shape-rendering',
  'text-rendering',
  'scrollbar-gutter',
  'overflow-inline',
  'overflow-block',
  'overscroll-behavior-inline',
  'overscroll-behavior-block',
  'font-palette',
  'animation-composition',
  'text-indent',
  'word-spacing',
  'hyphens',
  'line-break',
  'tab-size',
  'text-orientation',
  'text-shadow',
  'caret-color',
  'x',
  'y',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'paint-order',
  'vector-effect',
  'text-decoration-skip-ink',
  'border-collapse',
  'border-spacing',
  'caption-side',
  'empty-cells',
  'contain',
  'scroll-snap-type',
  'scroll-snap-align',
  'scroll-snap-stop',
  'scrollbar-color',
  'scrollbar-width',
  'text-size-adjust',
  'forced-color-adjust',
  'print-color-adjust',
  'backface-visibility',
  'transform-style',
  'perspective',
  'perspective-origin',
  'overflow-clip-margin',
  'inline-size',
  'block-size',
  'min-inline-size',
  'max-inline-size',
  'min-block-size',
  'max-block-size',
  'border-start-start-radius',
  'border-start-end-radius',
  'border-end-start-radius',
  'border-end-end-radius',
  'field-sizing',
  'interpolate-size',
  'ruby-position',
  'ruby-align',
  'view-transition-name',
  'view-transition-class',
  'anchor-name',
  'anchor-scope',
  'position-anchor',
  'position-area',
  'position-visibility',
  'letter-spacing',
  'text-align',
  'text-emphasis-position',
  'text-overflow',
  'text-transform',
  'visibility',
  'z-index'
] as const;

const independentProperties = new Set<string>(PROPERTY_EFFECT_INDEPENDENT_PROPERTIES);

/** Ordered writes for a normalized declaration name, including resets. Unknown is not an empty or singleton write set. */
export function knownPropertyWrites(property: string): readonly string[] | undefined {
  if (property.startsWith('--')) {
    return [property];
  }
  return (
    propertyEffects[property] ?? (independentProperties.has(property) ? [property] : undefined)
  );
}

export type PropertyEffectClassification =
  | { kind: 'custom-property'; effects: readonly string[] }
  | { kind: 'shorthand'; effects: readonly string[] }
  | { kind: 'longhand'; effects: readonly string[] }
  | { kind: 'unknown'; effects: readonly [] };

export function classifyPropertyEffect(property: string): PropertyEffectClassification {
  const effects = knownPropertyWrites(property);
  if (!effects) {
    return { kind: 'unknown', effects: [] };
  }
  if (property.startsWith('--')) {
    return { kind: 'custom-property', effects };
  }
  return { kind: effects.length > 1 ? 'shorthand' : 'longhand', effects };
}

export function isRegisteredPropertyEffect(property: string): boolean {
  return knownPropertyWrites(property) !== undefined;
}

export function effectsOfProperty(property: string): readonly string[] {
  // Pre-admission planners still key unregistered declarations by authored name.
  return knownPropertyWrites(property) ?? [property];
}
