/* global document */
import assert from 'node:assert/strict';
import console from 'node:console';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { URL } from 'node:url';
import { TextEncoder } from 'node:util';
import { chromium, firefox, webkit } from 'playwright';
import { boxValueSyntax } from '../../compiler/dist/domain/box-shorthand-values.js';
import { PROPERTY_EFFECT_SHORTHANDS } from '../../compiler/dist/domain/property-effects.js';

const compilerRequire = createRequire(new URL('../../compiler/package.json', import.meta.url));
const { transform } = compilerRequire('lightningcss');
const { version } = compilerRequire(
  join(dirname(compilerRequire.resolve('lightningcss')), '../package.json')
);

function inspect(property, value) {
  const declarations = [];
  const result = transform({
    filename: 'probe.css',
    code: new TextEncoder().encode(`.probe{${property}:${value}}`),
    visitor: {
      Declaration(node) {
        declarations.push(node);
      }
    }
  });
  assert.equal(declarations.length, 1);
  return { property, value, ast: declarations[0], output: result.code.toString().trim() };
}

const cases = [];
for (const property of PROPERTY_EFFECT_SHORTHANDS) {
  const syntax = boxValueSyntax(property);
  if (!syntax) {
    continue;
  }
  const fields =
    syntax.properties.length === 4
      ? ['top', 'right', 'bottom', 'left']
      : property.endsWith('-inline')
        ? ['inlineStart', 'inlineEnd']
        : ['blockStart', 'blockEnd'];
  for (const unit of ['px', 'em', 'rem', '%']) {
    for (let count = 1; count <= fields.length; count++) {
      const values = fields.slice(0, count).map((_, i) => (i + 1) * 5 + unit);
      const writes = syntax.distribute(values);
      if (!writes) {
        continue;
      }
      const row = inspect(property, values.join(' '));
      cases.push({ ...row, fields, writes });
    }
  }
}

const boundaries = [
  ['padding', '-5px'],
  ['padding', 'var(--space, 3px 4px)'],
  ['padding', 'env(safe-area-inset-top)'],
  ['margin', 'inherit'],
  ['margin', 'calc(1px + 2px)'],
  ['margin', '1.00000001px'],
  ['margin', '1px'],
  ['margin', 'auto 4px'],
  ['border', 'solid red'],
  ['background', 'red'],
  ['gap', '3px 4px'],
  ['border-radius', '1px 2px / 3px 4px'],
  ['overflow', 'hidden auto'],
  ['flex', '1'],
  ['--theme', '2px 4px'],
  ['future-layout', '1px 2px']
].map(([property, value]) => inspect(property, value));

async function observe(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    const rows = await page.evaluate(
      (inputs) =>
        inputs.map(({ property, value }) => {
          const style = document.createElement('div').style;
          style.setProperty(property, value);
          return Object.fromEntries(
            Array.from(style, (name) => [name, style.getPropertyValue(name)])
          );
        }),
      [...cases, ...boundaries].map(({ property, value }) => ({ property, value }))
    );
    return { name: engine.name(), version: browser.version(), rows };
  } finally {
    await browser.close();
  }
}

const engines = [];
for (const engine of [chromium, firefox, webkit]) {
  engines.push(await observe(engine));
}
const dir = new URL('../../artifacts/property-effects-audit/', import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(
  new URL('lightning.json', dir),
  JSON.stringify({ version, cases, boundaries, engines }, null, 2) + '\n'
);

for (const [index, { property, value, ast, fields, writes }] of cases.entries()) {
  assert.equal(ast.property, property);
  const expected = Object.fromEntries(writes.map((w) => [w.property, w.value]));
  for (const { name, rows } of engines) {
    assert.deepEqual(rows[index], expected, `${name} ${property}: ${value}`);
  }
  for (const [i, write] of writes.entries()) {
    const longhand = inspect(write.property, write.value).ast;
    assert.equal(longhand.property, write.property);
    assert.deepEqual(
      ast.value[fields[i]],
      longhand.value,
      `${property}: ${value} → ${write.property}`
    );
  }
}
const families = new Set(cases.map((row) => row.property));
assert.ok(families.size >= 16 && cases.length >= 156, 'Static box coverage decreased');
assert.ok(
  cases.reduce((count, row) => count + row.writes.length, 0) >= 472,
  'Longhand coverage decreased'
);
console.log(
  `Lightning CSS ${version} — ${families.size} box shorthands, ${cases.length} static cases agree with GSS and all three engines. ${boundaries.length} boundary probes recorded in artifacts/property-effects-audit/lightning.json`
);
