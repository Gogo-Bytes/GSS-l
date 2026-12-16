import { describe, expect, it } from 'vitest';
import {
  explicitRelationships,
  relationshipChanges,
  reviewReason
} from '../browser/webref-relationships.mjs';

const graph = (edges) =>
  explicitRelationships([
    { name: 'a' },
    { name: 'b' },
    { name: 'pair', ...edges },
    { name: 'parent', legacyAliasOf: 'pair' }
  ]);
const pair = graph({ longhands: ['a', 'b'] });

describe('Webref update evidence', () => {
  it('preserves direct reset and alias edges even when ordered leaf writes do not change', () => {
    const reset = graph({ longhands: ['a'], resetLonghands: ['b'] });
    expect(reset.get('pair').writes).toEqual(pair.get('pair').writes);
    expect(reset.get('pair').directResetWrites).toEqual(['b']);
    expect(relationshipChanges(pair, reset).map((c) => [c.property, c.fields])).toEqual([
      ['pair', ['longhands', 'resetLonghands', 'directResetWrites']]
    ]);
    const alias = graph({ legacyAliasOf: 'a' }),
      longhand = graph({ longhands: ['a'] });
    expect(alias.get('pair').writes).toEqual(longhand.get('pair').writes);
    expect(relationshipChanges(longhand, alias)[0].fields).toEqual(['longhands', 'legacyAliasOf']);
  });

  it('reports transitive order changes that an unordered CSSOM comparison cannot detect', () => {
    const next = graph({ longhands: ['b', 'a'] });
    expect(relationshipChanges(pair, next).map((c) => [c.property, c.fields])).toEqual([
      ['pair', ['longhands', 'writes']],
      ['parent', ['writes']]
    ]);
    expect(
      reviewReason(next.get('parent'), { observed: ['a', 'b'], registeredWrites: ['a', 'b'] }, true)
    ).toBe('registry-order');
  });

  it('does not promote missing edges, unknown writes or missing browser evidence', () => {
    expect(pair.has('a')).toBe(false);
    expect(reviewReason(pair.get('a'), undefined, true)).toBe('no-explicit-relationship');
    const relation = pair.get('pair');
    expect(reviewReason(relation, undefined, false)).toBe('outside-catalog');
    expect(reviewReason(relation, { observed: [], registeredWrites: null }, false)).toBe(
      'not-observed'
    );
    expect(reviewReason(relation, { observed: ['a', 'b'], registeredWrites: null }, false)).toBe(
      'unregistered'
    );
    expect(reviewReason(relation, { observed: ['a'], registeredWrites: ['a', 'b'] }, true)).toBe(
      'cssom-difference'
    );
    expect(reviewReason(relation, { observed: ['a', 'b'], registeredWrites: ['a'] }, true)).toBe(
      'registry-difference'
    );
    const matching = { observed: ['a', 'b'], registeredWrites: ['a', 'b'] };
    expect(reviewReason(relation, matching, false)).toBe('not-on-review-list');
    expect(reviewReason(relation, matching, true)).toBe('reviewed-writes-match');
  });
});
