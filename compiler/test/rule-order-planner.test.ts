import { describe, expect, it } from 'vitest';
import { compareRuleOrder } from '../src/domain/rule-order-planner.js';

const rule = (
  className: string,
  options: {
    property?: string;
    layer?: string;
    orderSlot?: number;
    wrappers?: readonly { kind: 'media' | 'supports' | 'container'; query: string }[];
  } = {}
) => ({
  className,
  identity: { property: options.property ?? 'color', orderSlot: options.orderSlot ?? 1 },
  ...options
});

describe('RuleOrderPlanner', () => {
  it('places unlayered rules after configured layers', () => {
    const config = { layers: ['reset', 'components'] };
    expect(
      compareRuleOrder(rule('reset', { layer: 'reset' }), rule('plain'), config)
    ).toBeGreaterThan(0);
    expect(
      compareRuleOrder(rule('components', { layer: 'components' }), rule('plain'), config)
    ).toBeGreaterThan(0);
  });

  it('uses configured layer order instead of class-name order', () => {
    const config = { layers: ['components', 'utilities'] };
    expect(
      compareRuleOrder(
        rule('z', { layer: 'components' }),
        rule('a', { layer: 'utilities' }),
        config
      )
    ).toBeLessThan(0);
  });

  it('uses registered condition order within the same layer', () => {
    const config = { conditions: { media: ['(min-width: 40rem)', '(min-width: 80rem)'] } };
    expect(
      compareRuleOrder(
        rule('wide', { wrappers: [{ kind: 'media', query: '(min-width: 80rem)' }] }),
        rule('narrow', { wrappers: [{ kind: 'media', query: '(min-width: 40rem)' }] }),
        config
      )
    ).toBeGreaterThan(0);
  });

  it('keeps the authored slot ahead of property render order', () => {
    expect(
      compareRuleOrder(
        rule('contextual', { orderSlot: 2, property: 'border' }),
        rule('pure', { orderSlot: 1, property: 'color' }),
        {}
      )
    ).toBeGreaterThan(0);
  });

  it.each(['media', 'container'] as const)(
    'orders mixed %s queries transitively and honors overrides',
    (kind) => {
      const narrow = '(min-width: 640px)';
      const landscape = '(min-width: 1200px) and (orientation: landscape)';
      const queries = [
        '(max-width: 1024px)',
        '(max-width: 640px)',
        narrow,
        '(min-width: 48rem)',
        '(min-width: 768px)',
        '(min-width: 1024px)',
        landscape,
        '(orientation: portrait)'
      ];
      const makeRule = (query: string) => rule('same', { wrappers: [{ kind, query }] });
      // Check every ordered pair, including non-adjacent pairs that a sort may never compare.
      for (const [index, query] of queries.entries()) {
        for (const later of queries.slice(index + 1)) {
          expect(compareRuleOrder(makeRule(query), makeRule(later), {})).toBeLessThan(0);
          expect(compareRuleOrder(makeRule(later), makeRule(query), {})).toBeGreaterThan(0);
        }
      }
      const config = { conditions: { [kind]: [landscape, narrow] } };
      expect(compareRuleOrder(makeRule(landscape), makeRule(narrow), config)).toBeLessThan(0);
      expect(
        compareRuleOrder(makeRule(narrow), makeRule('(max-width: 640px)'), config)
      ).toBeLessThan(0);
    }
  );

  it('orders canonically equivalent but distinct Unicode strings without locale collation ties', () => {
    const decomposed = 'cafe\u0301';
    const composed = 'caf\u00e9';
    expect(
      compareRuleOrder(rule('same', { layer: decomposed }), rule('same', { layer: composed }), {})
    ).toBeLessThan(0);
    expect(
      compareRuleOrder(
        rule('same', { wrappers: [{ kind: 'media', query: decomposed }] }),
        rule('same', { wrappers: [{ kind: 'media', query: composed }] }),
        {}
      )
    ).toBeLessThan(0);
    expect(compareRuleOrder(rule(decomposed), rule(composed), {})).toBeLessThan(0);
    expect(
      compareRuleOrder(
        rule('same', { property: `--${decomposed}` }),
        rule('same', { property: `--${composed}` }),
        {}
      )
    ).toBeLessThan(0);
  });

  it('has a deterministic fallback for unregistered values', () => {
    expect(
      compareRuleOrder(rule('a', { layer: 'zeta' }), rule('b', { layer: 'alpha' }), {})
    ).toBeGreaterThan(0);
  });
});

it('uses the cross-property slot rather than comparing property-local rank numbers', () => {
  const logical = {
    className: 'logical',
    identity: { property: 'margin-inline-start', atomRank: 2, orderSlot: 2 }
  };
  const physical = {
    className: 'physical',
    identity: { property: 'margin-left', atomRank: 1, orderSlot: 3 }
  };
  expect(compareRuleOrder(logical, physical, {})).toBeLessThan(0);
  const strongerLogical = { ...logical, identity: { ...logical.identity, orderSlot: 4 } };
  expect(compareRuleOrder(strongerLogical, physical, {})).toBeGreaterThan(0);
  const shorthand = {
    className: 'shorthand',
    identity: { property: 'margin', atomRank: 1, orderSlot: 4 }
  };
  expect(compareRuleOrder(physical, shorthand, {})).toBeLessThan(0);
});
