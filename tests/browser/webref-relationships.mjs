import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

export function explicitRelationships(properties) {
  const specs = new Map(properties.map((p) => [p.name, p]));
  assert.equal(specs.size, properties.length, 'Duplicate Webref property');
  function expand(name, parents = []) {
    const entry = specs.get(name);
    assert.ok(
      entry && !parents.includes(name),
      `Invalid Webref path: ${[...parents, name].join(' -> ')}`
    );
    const children = entry.legacyAliasOf
      ? [entry.legacyAliasOf]
      : [...(entry.longhands ?? []), ...(entry.resetLonghands ?? [])];
    return children.length
      ? [...new Set(children.flatMap((child) => expand(child, [...parents, name])))]
      : [name];
  }
  // A leaf reached from an explicit edge is a write. A catalog entry without edges is not singleton evidence.
  return new Map(
    properties
      .filter((p) => p.longhands?.length || p.resetLonghands?.length || p.legacyAliasOf)
      .map((p) => [
        p.name,
        {
          spec: p.href,
          longhands: p.longhands,
          resetLonghands: p.resetLonghands,
          legacyAliasOf: p.legacyAliasOf,
          writes: expand(p.name),
          directResetWrites: [
            ...new Set((p.resetLonghands ?? []).flatMap((child) => expand(child)))
          ].sort()
        }
      ])
  );
}

export function relationshipChanges(before, after) {
  const keys = ['longhands', 'resetLonghands', 'legacyAliasOf', 'writes', 'directResetWrites'];
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((property) => {
    const a = before.get(property),
      b = after.get(property);
    const fields = keys.filter((key) => !isDeepStrictEqual(a?.[key], b?.[key]));
    return fields.length ? [{ property, fields, before: a ?? null, after: b ?? null }] : [];
  });
}

export function reviewReason(relation, row, onReviewList) {
  if (!relation) {
    return 'no-explicit-relationship';
  }
  if (!row) {
    return 'outside-catalog';
  }
  if (!row.observed.length) {
    return 'not-observed';
  }
  const names = [...relation.writes].sort();
  if (!isDeepStrictEqual(row.observed, names)) {
    return 'cssom-difference';
  }
  if (row.registeredWrites === null) {
    return 'unregistered';
  }
  if (!isDeepStrictEqual([...row.registeredWrites].sort(), names)) {
    return 'registry-difference';
  }
  if (!isDeepStrictEqual(row.registeredWrites, relation.writes)) {
    return 'registry-order';
  }
  return onReviewList ? 'reviewed-writes-match' : 'not-on-review-list';
}
