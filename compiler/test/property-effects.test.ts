import { propertyWriteRelation } from '../src/domain/property-write-relation.js';
import { boxValueSyntax, hasInvalidBoxWhitespace } from '../src/domain/box-shorthand-values.js';
import { comparePropertyRenderOrder } from '../src/domain/module-order-policy.js';
import { describe, expect, it } from 'vitest';
import {
  PROPERTY_EFFECT_INDEPENDENT_PROPERTIES,
  PROPERTY_EFFECT_REGISTRY_VERSION,
  PROPERTY_EFFECT_SHORTHANDS,
  classifyPropertyEffect,
  effectsOfProperty,
  isRegisteredPropertyEffect,
  knownPropertyWrites
} from '../src/domain/property-effects.js';

const registeredShorthandEffects = {
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
  inset: ['top', 'right', 'bottom', 'left'],
  'scroll-margin': [
    'scroll-margin-top',
    'scroll-margin-right',
    'scroll-margin-bottom',
    'scroll-margin-left'
  ],
  'scroll-padding': [
    'scroll-padding-top',
    'scroll-padding-right',
    'scroll-padding-bottom',
    'scroll-padding-left'
  ],
  'margin-inline': ['margin-inline-start', 'margin-inline-end'],
  'margin-block': ['margin-block-start', 'margin-block-end'],
  'padding-inline': ['padding-inline-start', 'padding-inline-end'],
  'padding-block': ['padding-block-start', 'padding-block-end'],
  'inset-inline': ['inset-inline-start', 'inset-inline-end'],
  'inset-block': ['inset-block-start', 'inset-block-end'],
  'border-block-start': [
    'border-block-start-width',
    'border-block-start-style',
    'border-block-start-color'
  ],
  'border-block-end': [
    'border-block-end-width',
    'border-block-end-style',
    'border-block-end-color'
  ],
  'border-inline-start': [
    'border-inline-start-width',
    'border-inline-start-style',
    'border-inline-start-color'
  ],
  'border-inline-end': [
    'border-inline-end-width',
    'border-inline-end-style',
    'border-inline-end-color'
  ],
  'border-inline': [
    'border-inline-start-width',
    'border-inline-start-style',
    'border-inline-start-color',
    'border-inline-end-width',
    'border-inline-end-style',
    'border-inline-end-color'
  ],
  'border-block': [
    'border-block-start-width',
    'border-block-start-style',
    'border-block-start-color',
    'border-block-end-width',
    'border-block-end-style',
    'border-block-end-color'
  ],
  'scroll-margin-inline': ['scroll-margin-inline-start', 'scroll-margin-inline-end'],
  'scroll-margin-block': ['scroll-margin-block-start', 'scroll-margin-block-end'],
  'scroll-padding-inline': ['scroll-padding-inline-start', 'scroll-padding-inline-end'],
  'scroll-padding-block': ['scroll-padding-block-start', 'scroll-padding-block-end'],
  border: [
    'border-top-width',
    'border-top-style',
    'border-top-color',
    'border-right-width',
    'border-right-style',
    'border-right-color',
    'border-bottom-width',
    'border-bottom-style',
    'border-bottom-color',
    'border-left-width',
    'border-left-style',
    'border-left-color',
    'border-image-source',
    'border-image-slice',
    'border-image-width',
    'border-image-outset',
    'border-image-repeat'
  ],
  'border-top': ['border-top-width', 'border-top-style', 'border-top-color'],
  'border-right': ['border-right-width', 'border-right-style', 'border-right-color'],
  'border-bottom': ['border-bottom-width', 'border-bottom-style', 'border-bottom-color'],
  'border-left': ['border-left-width', 'border-left-style', 'border-left-color'],
  'border-width': [
    'border-top-width',
    'border-right-width',
    'border-bottom-width',
    'border-left-width'
  ],
  'border-style': [
    'border-top-style',
    'border-right-style',
    'border-bottom-style',
    'border-left-style'
  ],
  'border-color': [
    'border-top-color',
    'border-right-color',
    'border-bottom-color',
    'border-left-color'
  ],
  'border-radius': [
    'border-top-left-radius',
    'border-top-right-radius',
    'border-bottom-right-radius',
    'border-bottom-left-radius'
  ],
  'border-image': [
    'border-image-source',
    'border-image-slice',
    'border-image-width',
    'border-image-outset',
    'border-image-repeat'
  ],
  'corner-shape': [
    'corner-top-left-shape',
    'corner-top-right-shape',
    'corner-bottom-right-shape',
    'corner-bottom-left-shape'
  ],
  background: [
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
  ],
  'background-position': ['background-position-x', 'background-position-y'],
  overflow: ['overflow-x', 'overflow-y'],
  'overscroll-behavior': ['overscroll-behavior-x', 'overscroll-behavior-y'],
  container: ['container-name', 'container-type'],
  offset: ['offset-position', 'offset-path', 'offset-distance', 'offset-rotate', 'offset-anchor'],
  marker: ['marker-start', 'marker-mid', 'marker-end'],
  'contain-intrinsic-size': ['contain-intrinsic-width', 'contain-intrinsic-height'],
  gap: ['row-gap', 'column-gap'],
  'grid-gap': ['row-gap', 'column-gap'],
  'grid-row-gap': ['row-gap'],
  'grid-column-gap': ['column-gap'],
  grid: [
    'grid-template-rows',
    'grid-template-columns',
    'grid-template-areas',
    'grid-auto-rows',
    'grid-auto-columns',
    'grid-auto-flow'
  ],
  'grid-template': ['grid-template-rows', 'grid-template-columns', 'grid-template-areas'],
  'grid-area': ['grid-row-start', 'grid-column-start', 'grid-row-end', 'grid-column-end'],
  'grid-row': ['grid-row-start', 'grid-row-end'],
  'grid-column': ['grid-column-start', 'grid-column-end'],
  'grid-auto-flow': ['grid-auto-flow'],
  'place-content': ['align-content', 'justify-content'],
  'place-items': ['align-items', 'justify-items'],
  'place-self': ['align-self', 'justify-self'],
  flex: ['flex-grow', 'flex-shrink', 'flex-basis'],
  'flex-flow': ['flex-direction', 'flex-wrap'],
  columns: ['column-width', 'column-count', 'column-height', 'column-wrap'],
  'corner-top-shape': ['corner-top-left-shape', 'corner-top-right-shape'],
  'corner-bottom-shape': ['corner-bottom-left-shape', 'corner-bottom-right-shape'],
  'corner-left-shape': ['corner-top-left-shape', 'corner-bottom-left-shape'],
  'corner-right-shape': ['corner-top-right-shape', 'corner-bottom-right-shape'],
  'corner-block-start-shape': ['corner-start-start-shape', 'corner-start-end-shape'],
  'corner-block-end-shape': ['corner-end-start-shape', 'corner-end-end-shape'],
  'corner-inline-start-shape': ['corner-start-start-shape', 'corner-end-start-shape'],
  'corner-inline-end-shape': ['corner-start-end-shape', 'corner-end-end-shape'],
  'column-rule': ['column-rule-width', 'column-rule-style', 'column-rule-color'],
  'list-style': ['list-style-position', 'list-style-image', 'list-style-type'],
  outline: ['outline-width', 'outline-style', 'outline-color'],
  'text-decoration': [
    'text-decoration-line',
    'text-decoration-style',
    'text-decoration-color',
    'text-decoration-thickness'
  ],
  font: [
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
  ],
  'scroll-timeline': ['scroll-timeline-name', 'scroll-timeline-axis'],
  'view-timeline': ['view-timeline-name', 'view-timeline-axis', 'view-timeline-inset'],
  'position-try': ['position-try-order', 'position-try-fallbacks'],
  'text-box': ['text-box-trim', 'text-box-edge'],
  'text-emphasis': ['text-emphasis-style', 'text-emphasis-color'],
  'white-space': ['white-space-collapse', 'text-wrap-mode', 'white-space-trim'],
  'text-wrap': ['text-wrap-mode', 'text-wrap-style'],
  'word-wrap': ['overflow-wrap'],
  'font-synthesis': [
    'font-synthesis-weight',
    'font-synthesis-style',
    'font-synthesis-small-caps',
    'font-synthesis-position'
  ],
  'font-variant': [
    'font-variant-ligatures',
    'font-variant-caps',
    'font-variant-numeric',
    'font-variant-east-asian',
    'font-variant-alternates',
    'font-variant-position',
    'font-variant-emoji'
  ],
  transition: [
    'transition-property',
    'transition-duration',
    'transition-timing-function',
    'transition-delay',
    'transition-behavior'
  ],
  animation: [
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
  ],
  mask: [
    'mask-image',
    'mask-mode',
    'mask-position',
    'mask-size',
    'mask-repeat',
    'mask-origin',
    'mask-clip',
    'mask-composite',
    'mask-border-source',
    'mask-border-slice',
    'mask-border-width',
    'mask-border-outset',
    'mask-border-repeat',
    'mask-border-mode'
  ],
  'mask-border': [
    'mask-border-source',
    'mask-border-slice',
    'mask-border-width',
    'mask-border-outset',
    'mask-border-repeat',
    'mask-border-mode'
  ]
} as const;

describe('PropertyEffectRegistry', () => {
  it('has an explicit dataset version', () => {
    expect(PROPERTY_EFFECT_REGISTRY_VERSION).toBe(1);
  });

  it.each([
    ['margin', 'margin-left'],
    ['padding', 'padding-left'],
    ['inset', 'right'],
    ['border', 'border-top-color'],
    ['border-top', 'border-top-style'],
    ['border-color', 'border-left-color'],
    ['background', 'background-image'],
    ['font', 'font-family'],
    ['animation', 'animation-name'],
    ['transition', 'transition-duration'],
    ['flex', 'flex-basis'],
    ['grid', 'grid-template-columns'],
    ['grid-area', 'grid-column-end'],
    ['grid-gap', 'row-gap'],
    ['mask', 'mask-composite']
  ])('%s exposes the effect of %s', (property, effect) => {
    expect(effectsOfProperty(property)).toContain(effect);
  });

  it('keeps every registered shorthand relationship represented and duplicate-free', () => {
    expect(new Set(PROPERTY_EFFECT_SHORTHANDS).size).toBe(PROPERTY_EFFECT_SHORTHANDS.length);
    for (const [shorthand, expectedEffects] of Object.entries(registeredShorthandEffects)) {
      const effects = effectsOfProperty(shorthand);
      expect(effects).toEqual(expectedEffects);
      expect(new Set(effects).size).toBe(effects.length);
      const expectedKind = expectedEffects.length > 1 ? 'shorthand' : 'longhand';
      expect(classifyPropertyEffect(shorthand)).toEqual({
        kind: expectedKind,
        effects: expectedEffects
      });
      for (const effect of expectedEffects) {
        expect(isRegisteredPropertyEffect(effect)).toBe(true);
        expect(classifyPropertyEffect(effect)).toEqual({ kind: 'longhand', effects: [effect] });
      }
    }
  });

  it('classifies every accepted independent property explicitly', () => {
    for (const property of PROPERTY_EFFECT_INDEPENDENT_PROPERTIES) {
      expect(classifyPropertyEffect(property)).toEqual({ kind: 'longhand', effects: [property] });
      expect(isRegisteredPropertyEffect(property)).toBe(true);
    }
  });

  it.each(['box-shadow', 'letter-spacing', 'text-transform', 'outline-offset', 'order'])(
    'registers %s as an independent singleton, not a shorthand reset effect',
    (property) => {
      expect(PROPERTY_EFFECT_INDEPENDENT_PROPERTIES).toContain(property);
      expect(classifyPropertyEffect(property)).toEqual({ kind: 'longhand', effects: [property] });
      for (const shorthand of ['outline', 'font', 'border', 'background', 'flex']) {
        expect(effectsOfProperty(shorthand)).not.toContain(property);
      }
    }
  );

  it('keeps the independent property inventory duplicate-free', () => {
    expect(new Set(PROPERTY_EFFECT_INDEPENDENT_PROPERTIES).size).toBe(
      PROPERTY_EFFECT_INDEPENDENT_PROPERTIES.length
    );
  });

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'does not inherit an apparent property effect from the object prototype: %s',
    (property) => {
      expect(classifyPropertyEffect(property)).toEqual({ kind: 'unknown', effects: [] });
      expect(isRegisteredPropertyEffect(property)).toBe(false);
      expect(effectsOfProperty(property)).toEqual([property]);
    }
  );

  it('keeps unknown properties outside the registered completeness invariant', () => {
    expect(classifyPropertyEffect('definitely-unknown-property')).toEqual({
      kind: 'unknown',
      effects: []
    });
    expect(isRegisteredPropertyEffect('definitely-unknown-property')).toBe(false);
    expect(effectsOfProperty('definitely-unknown-property')).toEqual([
      'definitely-unknown-property'
    ]);
  });

  it('includes every represented font-variant reset effect in font shorthand', () => {
    expect(effectsOfProperty('font')).toEqual(
      expect.arrayContaining([
        'font-variant-caps',
        'font-variant-ligatures',
        'font-variant-numeric',
        'font-variant-east-asian',
        'font-variant-alternates',
        'font-variant-position',
        'font-variant-emoji'
      ])
    );
  });

  it('orders a containing shorthand before its longhand override', () => {
    expect(comparePropertyRenderOrder('border', 'border-top-color')).toBeLessThan(0);
    expect(comparePropertyRenderOrder('border-top-color', 'border')).toBeGreaterThan(0);
  });

  it('orders logical border-inline-start before physical border shorthand in tie key', () => {
    expect(propertyWriteRelation('border', 'border-inline-start')).toBe('directional');
    expect(comparePropertyRenderOrder('border-inline-start', 'border')).toBeLessThan(0);
  });

  it('classifies custom properties, longhands, shorthands, and unknowns', () => {
    expect(classifyPropertyEffect('--brand')).toMatchObject({ kind: 'custom-property' });
    expect(classifyPropertyEffect('color')).toMatchObject({ kind: 'longhand' });
    expect(classifyPropertyEffect('border')).toMatchObject({ kind: 'shorthand' });
    expect(classifyPropertyEffect('grid')).toMatchObject({ kind: 'shorthand' });
    expect(classifyPropertyEffect('all')).toMatchObject({ kind: 'unknown' });
  });

  it('distinguishes registered effects from an unsafe unknown shorthand', () => {
    expect(isRegisteredPropertyEffect('color')).toBe(true);
    expect(isRegisteredPropertyEffect('border')).toBe(true);
    expect(isRegisteredPropertyEffect('--brand')).toBe(true);
    expect(isRegisteredPropertyEffect('all')).toBe(false);
  });

  it('distinguishes registered writes, including aliases, from pre-admission name keys', () => {
    expect(knownPropertyWrites('--Tone')).toEqual(['--Tone']);
    expect(knownPropertyWrites('--tone')).toEqual(['--tone']);
    expect(knownPropertyWrites('word-wrap')).toEqual(['overflow-wrap']);
    expect(knownPropertyWrites('future-paint')).toBeUndefined();
    expect(effectsOfProperty('future-paint')).toEqual(['future-paint']);
  });
});

it.each([
  ['word-wrap', 'overflow-wrap', 'shared-write'],
  ['border', 'border-image-source', 'shared-write'],
  ['corner-block-start-shape', 'corner-top-left-shape', 'directional'],
  ['corner-left-shape', 'corner-bottom-shape', 'shared-write'],
  ['margin-inline-start', 'margin-left', 'directional'],
  ['inline-size', 'height', 'directional'],
  ['margin-inline-start', 'padding-left', 'disjoint'],
  ['margin-inline-start', 'margin-inline-end', 'disjoint'],
  ['--Tone', '--tone', 'disjoint'],
  ['future-paint', 'color', 'unknown'],
  ['future-paint', 'future-paint', 'shared-write'],
  ['all', 'color', 'shared-write']
])('compares registered writes without inferring coverage: %s / %s', (a, b, expected) => {
  expect(propertyWriteRelation(a, b)).toBe(expected);
  expect(propertyWriteRelation(b, a)).toBe(expected);
});

it('uses a transitive total property order instead of pairwise containment/lexical cycles', () => {
  const properties = [
    'inset',
    'bottom',
    'height',
    'border',
    'border-image',
    'border-image-source',
    'gap',
    'grid-gap',
    'row-gap',
    'inline-size'
  ];
  for (const a of properties) {
    for (const b of properties) {
      for (const c of properties) {
        if (comparePropertyRenderOrder(a, b) < 0 && comparePropertyRenderOrder(b, c) < 0) {
          expect(comparePropertyRenderOrder(a, c), `${a} < ${b} < ${c}`).toBeLessThan(0);
        }
      }
    }
  }
  const permutations = (items: string[]): string[][] =>
    items.length === 0
      ? [[]]
      : items.flatMap((item, index) =>
          permutations(items.filter((_, i) => i !== index)).map((rest) => [item, ...rest])
        );
  const expected = ['inset', 'bottom', 'height'].sort(comparePropertyRenderOrder);
  for (const permutation of permutations(['inset', 'bottom', 'height'])) {
    expect(permutation.sort(comparePropertyRenderOrder)).toEqual(expected);
  }
});

it('distributes complete component lists in CSS grammar order, without resolving units or direction', () => {
  expect(boxValueSyntax('inset')?.distribute(['-.5em', '+2PX', '3%'])).toEqual([
    { property: 'top', value: '-.5em' },
    { property: 'right', value: '+2PX' },
    { property: 'bottom', value: '3%' },
    { property: 'left', value: '+2PX' }
  ]);
  expect(boxValueSyntax('padding-inline')?.distribute(['10%'])).toEqual([
    { property: 'padding-inline-start', value: '10%' },
    { property: 'padding-inline-end', value: '10%' }
  ]);
});

it('only proves non-CSS whitespace invalid in literal box units, keywords or delimiters', () => {
  for (const value of ['1px\u00a02px', '1p\u2028x', '\ufeff1px', '1px\v2px']) {
    expect(hasInvalidBoxWhitespace('padding-inline', value)).toBe(true);
    expect(hasInvalidBoxWhitespace('margin-left', value)).toBe(true);
    expect(hasInvalidBoxWhitespace('--space', value)).toBe(false);
  }
  for (const value of [
    '1px\r\n2px',
    '1px/*\u00a0*/ 2px',
    'var(--my\u00a0space)',
    '1px\u00a02px var(--space)',
    'auto',
    'calc(1px + 2px)'
  ]) {
    expect(hasInvalidBoxWhitespace('margin', value)).toBe(false);
  }
});

it('declines the whole split when any component or the grammar is outside the reviewed subset', () => {
  for (const components of [
    [],
    ['1px', '2px', '3px'],
    ['1px', 'var(--end)'],
    ['-0px'],
    ['1px\u00a02px']
  ]) {
    expect(boxValueSyntax('padding-block')!.distribute(components)).toBeUndefined();
  }
  expect(boxValueSyntax('border-width')!.distribute(['1rem'])).toBeUndefined();
  expect(boxValueSyntax('scroll-margin')!.distribute(['10%'])).toBeUndefined();
  for (const property of ['gap', 'border-radius', 'border', 'future-paint']) {
    expect(boxValueSyntax(property)).toBeUndefined();
  }
});
