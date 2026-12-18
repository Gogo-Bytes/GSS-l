/* global document, window */
import assert from 'node:assert/strict';
import console from 'node:console';
import { URL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import process from 'node:process';
import { chromium, firefox, webkit } from 'playwright';
import { propertiesMayOverlapForModuleOrder } from '../../compiler/dist/domain/module-order-policy.js';
import { localEffectKeys } from '../../compiler/dist/domain/atomization-writes.js';
import {
  classifyPropertyEffect,
  PROPERTY_EFFECT_SHORTHANDS
} from '../../compiler/dist/domain/property-effects.js';

const require = createRequire(import.meta.url);
const catalog = require('mdn-data').css.properties;
const properties = Object.keys(catalog)
  .filter((name) => catalog[name].status === 'standard' && !name.startsWith('-'))
  .sort();
const browser = await chromium.launch();
let observations;
const engine = browser.version();
try {
  const page = await browser.newPage();
  observations = await page.evaluate(
    (names) =>
      names.map((property) => {
        const style = document.createElement('i').style;
        style.setProperty(property, 'initial');
        return { property, observed: Array.from(style).sort() };
      }),
    properties
  );
} finally {
  await browser.close();
}

function compare({ property, observed }, { kind, effects }) {
  const missing = observed.filter((name) => !effects.includes(name));
  const unobserved = effects.filter((name) => !observed.includes(name)).sort();
  const prefixed = missing.filter((name) => name.startsWith('-'));
  let status = 'same-names';
  if (!observed.length) {
    status = 'not-observed';
  } else if (kind === 'unknown') {
    status = 'unregistered';
  } else if (missing.length) {
    status = missing.length === prefixed.length ? 'engine-prefixed-names' : 'review-missing';
  } else if (unobserved.length) {
    status = 'registry-only-names';
  }
  return {
    property,
    status,
    kind,
    registeredWrites: kind === 'unknown' ? null : effects,
    observed,
    missing,
    unobserved,
    prefixed
  };
}
const rows = observations.map((row) => compare(row, classifyPropertyEffect(row.property)));

// Fault injection changes only the registry input, never the independent CSSOM observations.
const controls = [
  {
    property: 'white-space',
    faulty: { kind: 'longhand', effects: ['white-space'] },
    expected: ['text-wrap-mode', 'white-space-collapse']
  },
  {
    property: 'border',
    faulty: {
      kind: 'shorthand',
      effects: classifyPropertyEffect('border').effects.filter(
        (name) => !name.startsWith('border-image-')
      )
    },
    expected: [
      'border-image-outset',
      'border-image-repeat',
      'border-image-slice',
      'border-image-source',
      'border-image-width'
    ]
  }
].map(({ property, faulty, expected }) => {
  const row = rows.find((item) => item.property === property);
  const injected = compare(row, faulty);
  assert.equal(injected.status, 'review-missing');
  for (const effect of expected) {
    assert(injected.missing.includes(effect), `Control failed to detect ${property} → ${effect}`);
    assert(!row.missing.includes(effect), `Registry no longer covers ${property} → ${effect}`);
  }
  return { property, injected };
});

async function auditPruning(page) {
  const pairs = PROPERTY_EFFECT_SHORTHANDS.flatMap((shorthand) =>
    localEffectKeys(shorthand).map((longhand) => [shorthand, longhand])
  );
  const results = await page.evaluate(
    (pairs) => {
      const style = document.createElement('i').style;
      return pairs.map(([shorthand, longhand]) => {
        style.cssText = '';
        style.setProperty(longhand, 'inherit');
        const before = style.getPropertyValue(longhand);
        style.setProperty(shorthand, 'initial');
        const after = style.getPropertyValue(longhand);
        const supported = before === 'inherit' && window.CSS.supports(shorthand, 'initial');
        return { shorthand, longhand, supported, after };
      });
    },
    [...pairs, ['margin', 'padding-left']]
  );
  const control = results.pop();
  assert.ok(control.supported && control.after === 'inherit', 'Unrelated longhand must survive');
  const tested = results.filter((row) => row.supported);
  const unexpected = tested.filter((row) => row.after !== 'initial');
  return { results, tested: tested.length, unexpected, control };
}

async function auditOrderAliases(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    const observed = await page.evaluate((catalogNames) => {
      const style = document.createElement('i').style;
      const names = new Set(catalogNames);
      for (const key in style) {
        if (typeof style[key] !== 'string') {
          continue;
        }
        names.add(
          key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/^webkit-/, '-webkit-')
        );
      }
      for (const name of [...names]) {
        if (!name.startsWith('-')) {
          for (const prefix of ['-webkit-', '-moz-', '-epub-']) {
            names.add(prefix + name);
          }
        }
      }
      const writes = [];
      for (const property of names) {
        if (property === 'all') {
          continue;
        }
        style.cssText = '';
        style.setProperty(property, 'initial');
        for (const effect of style) {
          if (property !== effect) {
            writes.push([property, effect]);
          }
        }
      }
      return writes;
    }, Object.keys(catalog));
    const missing = observed.filter(
      ([property, effect]) => !propertiesMayOverlapForModuleOrder(property, effect)
    );
    const pruning = await auditPruning(page);
    console.log(
      `${engine.name()} ${browser.version()} — ${observed.length} writes, ${missing.length} missing order relationships, ` +
        `${pruning.tested} supported reset pairs, ${pruning.unexpected.length} unexpected reset results`
    );
    return { engine: engine.name(), version: browser.version(), observed, missing, pruning };
  } finally {
    await browser.close();
  }
}

const report = {
  catalog: `mdn-data@${require('mdn-data/package.json').version}`,
  chromium: engine,
  playwright: require('playwright/package.json').version,
  value: 'initial',
  rows,
  controls
};
const dir = new URL('../../artifacts/property-effects-audit/', import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(new URL('report.json', dir), JSON.stringify(report, null, 2) + '\n');
const expanded = rows.filter((row) => row.observed.length > 1);
const candidates = expanded.filter((row) => row.missing.length);
console.log(
  `${report.catalog}; Chromium ${engine}; ${rows.length} properties, ${expanded.length} enumerate multiple names, ${candidates.length} with missing names. Both fault controls detected. See artifacts/property-effects-audit/report.json`
);
for (const row of candidates) {
  console.log(`${row.property} (${row.kind}, ${row.status}): ${row.missing.join(', ')}`);
}

if (process.argv.includes('--aliases')) {
  const engines = [];
  for (const engine of [chromium, firefox, webkit]) {
    engines.push(await auditOrderAliases(engine));
  }
  await writeFile(new URL('aliases.json', dir), JSON.stringify(engines, null, 2) + '\n');
  for (const { engine, pruning } of engines) {
    assert.ok(pruning.tested > 0, `${engine} did not test any shorthand resets`);
    assert.deepEqual(pruning.unexpected, [], `${engine} did not reset every assumed longhand`);
  }
}
