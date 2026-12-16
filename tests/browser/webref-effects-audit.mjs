import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import console from 'node:console';
import {
  explicitRelationships,
  relationshipChanges,
  reviewReason
} from './webref-relationships.mjs';

const production = {
  version: '8.8.0',
  sha256: 'cf198a6fe97c168c30226c9c55732e013d8b39997b7df764f50d6af4c3038cb7'
};
// The review list grants write-set recognition only. It does not grant expansion of declaration values.
const reviewed =
  `background-position border-block border-block-color border-block-end border-block-start border-block-style
border-block-width border-bottom border-color border-image border-inline border-inline-color border-inline-end
border-inline-start border-inline-style border-inline-width
border-left border-radius border-right border-style border-top border-width column-rule contain-intrinsic-size
container corner-shape flex flex-flow gap grid grid-area grid-column grid-row grid-template inset inset-block
inset-inline margin margin-block margin-inline marker outline overflow overscroll-behavior padding padding-block
padding-inline place-content place-items place-self scroll-margin scroll-margin-block scroll-margin-inline
scroll-padding scroll-padding-block scroll-padding-inline text-emphasis text-wrap transition word-wrap`.split(
    /\s+/
  );

async function snapshot(path, { version, sha256 }) {
  const raw = await readFile(path);
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    sha256,
    `Expected @webref/css@${version} package/css.json`
  );
  const { properties } = JSON.parse(raw);
  const relationships = explicitRelationships(properties);
  const source = {
    version,
    sha256,
    tarball: `https://registry.npmjs.org/@webref/css/-/css-${version}.tgz`,
    properties: properties.length,
    explicitRelationships: relationships.size
  };
  return { relationships, source };
}

const [basePath, mode, ...args] = process.argv.slice(2);
assert.ok(
  basePath &&
    (mode === '--compare' ? args.length === 3 : (!mode || mode === '--write') && !args.length),
  'Usage: webref-effects-audit.mjs BASE/css.json [--write | --compare CANDIDATE/css.json VERSION SHA256]'
);
const base = await snapshot(basePath, production);
const dir = new URL('../../artifacts/property-effects-audit/', import.meta.url);
const { rows, chromium, catalog, playwright, value } = JSON.parse(
  await readFile(new URL('report.json', dir), 'utf8')
);

if (mode === '--compare') {
  const [path, version, sha256] = args;
  const pkg = JSON.parse(await readFile(join(dirname(path), 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@webref/css');
  assert.equal(pkg.version, version);
  const next = await snapshot(path, { version, sha256 });
  assert.ok(
    rows.every((r) =>
      r.kind === 'unknown' ? r.registeredWrites === null : Array.isArray(r.registeredWrites)
    ),
    'Re-run property-effects:audit for ordered registry evidence'
  );
  const observations = new Map(rows.map((r) => [r.property, r]));
  const names = new Set([...base.relationships.keys(), ...next.relationships.keys(), ...reviewed]);
  const review = [...names].sort().map((property) => {
    const relation = next.relationships.get(property),
      row = observations.get(property),
      onReviewList = reviewed.includes(property);
    return {
      property,
      onReviewList,
      reason: reviewReason(relation, row, onReviewList),
      spec: relation?.spec,
      writes: relation?.writes,
      kind: row?.kind,
      registeredWrites: row?.registeredWrites,
      observed: row?.observed
    };
  });
  const changes = relationshipChanges(base.relationships, next.relationships);
  const report = {
    base: base.source,
    candidate: next.source,
    chromium,
    playwright,
    catalog,
    value,
    catalogSize: rows.length,
    changes,
    review
  };
  await writeFile(new URL('webref-update.json', dir), JSON.stringify(report, null, 2) + '\n');
  console.log(
    `${base.source.version} -> ${version}: ${changes.length} changed relationships. See artifacts/property-effects-audit/webref-update.json; production data was not written.`
  );
} else {
  const candidates = rows.flatMap(({ property, observed, missing, unobserved, kind }) => {
    const r = base.relationships.get(property);
    if (!r) {
      return [];
    }
    const writes = [...r.writes].sort();
    const registered = new Set([...observed.filter((n) => !missing.includes(n)), ...unobserved]);
    return [
      {
        property,
        spec: r.spec,
        kind,
        writes,
        directResetWrites: r.directResetWrites,
        registryOnly: [...registered].filter((n) => !writes.includes(n)),
        missingFromRegistry: writes.filter((n) => !registered.has(n)),
        browserOnly: observed.filter((n) => !writes.includes(n)),
        specOnly: writes.filter((n) => !observed.includes(n))
      }
    ];
  });
  const border = candidates.find((p) => p.property === 'border');
  assert.equal(border.writes.length, 17);
  assert.deepEqual(
    border.directResetWrites,
    ['outset', 'repeat', 'slice', 'source', 'width'].map((s) => `border-image-${s}`)
  );
  assert.ok(candidates.find((p) => p.property === 'white-space').writes.includes('text-wrap-mode'));
  assert.deepEqual(candidates.find((p) => p.property === 'word-wrap').writes, ['overflow-wrap']);
  assert.ok(!candidates.some((p) => p.property === 'all'));
  await writeFile(
    new URL('webref-candidates.json', dir),
    JSON.stringify({ webref: production.version, chromium, catalog, candidates }, null, 2) + '\n'
  );
  const entries = reviewed.map((name) => {
    const c = candidates.find((p) => p.property === name);
    assert.ok(
      c && !c.browserOnly.length && !c.specOnly.length,
      `Review CSSOM/Webref disagreement: ${name}`
    );
    return `  ${JSON.stringify([name, base.relationships.get(name).writes])}`;
  });
  const output =
    `// Generated from @webref/css ${production.version} by webref-effects-audit.mjs. Do not edit.\n` +
    'export const webrefFamilies = [\n' +
    entries.join(',\n') +
    '\n] as const;\n';
  const target = new URL('../../compiler/src/domain/webref-effects.generated.ts', import.meta.url);
  if (mode === '--write') {
    await writeFile(target, output);
  } else {
    assert.equal(await readFile(target, 'utf8'), output, 'Generated Webref data is stale');
  }
  console.log(
    `${entries.length} reviewed families; ${mode === '--write' ? 'generated' : 'checked'} static production data.`
  );
  console.log(
    `${candidates.length} explicit Webref relationship candidates across ${rows.length} catalog entries; ${candidates.filter((p) => p.browserOnly.length || p.specOnly.length).length} differ from CSSOM.`
  );
}
