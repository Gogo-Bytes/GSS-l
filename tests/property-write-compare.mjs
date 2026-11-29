import assert from 'node:assert/strict';
import console from 'node:console';
import { resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import mdn from 'mdn-data';

// Both dist trees must resolve their package dependencies. Neither session mocks property lookup.
const [baselineDir, nextDir = 'compiler/dist'] = process.argv.slice(2);
assert.ok(baselineDir, 'Pass the baseline compiler dist directory and optionally the candidate dist directory');
assert.notEqual(resolve(baselineDir), resolve(nextDir));
const load = async dir => ({
  compiler: await import(pathToFileURL(resolve(dir, 'index.js')).href),
  facts: await import(pathToFileURL(resolve(dir, 'domain/property-effects.js')).href),
  order: await import(pathToFileURL(resolve(dir, 'domain/module-order-policy.js')).href)
});
const [old, next] = await Promise.all([load(baselineDir), load(nextDir)]);
const names = new Set([...Object.keys(mdn.css.properties), ...old.facts.PROPERTY_EFFECT_SHORTHANDS,
  ...next.facts.PROPERTY_EFFECT_SHORTHANDS, 'future-paint', '--Tone']);
function compile(build, source) {
  const s = build.compiler.createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const update = s.replaceStylesheet({ id: '/p/A.gss', source });
  return [update, s.finalize()];
}
for (const name of names) {
  const expected = old.facts.classifyPropertyEffect(name);
  assert.deepEqual(next.facts.classifyPropertyEffect(name), expected, name);
  assert.deepEqual(next.facts.knownPropertyWrites(name), expected.kind === 'unknown' ? undefined : expected.effects, name);
  assert.deepEqual(next.facts.effectsOfProperty(name), old.facts.effectsOfProperty(name), name);
  for (const query of ['propertyOrderPriority', 'isPhysicalSingleEffectLonghand', 'isPropertyOrderReuseBarrier']) {
    assert.equal(next.order[query](name), old.order[query](name), `${query}: ${name}`);
  }
  for (const other of names) {
    assert.equal(next.order.propertiesMayOverlapForModuleOrder(name, other), old.order.propertiesMayOverlapForModuleOrder(name, other), `${name} / ${other}`);
    assert.equal(next.order.comparePropertyRenderOrder(name, other), old.order.comparePropertyRenderOrder(name, other), `${name} / ${other}`);
  }
}
const combinations = ['.box{margin:var(--space);margin-left:9px}', '.box{margin-left:1px;margin-inline-start:9px}',
  '.root[x] > .box{color:red}.box::before{color:blue}', '.box{color:red;all:unset;color:blue}',
  '.box:global(.active){word-wrap:break-word;overflow-wrap:normal}', '.box :global(.child){future-paint:1}',
  '.box{margin-left:1px;margin-inline-start:9px;future-paint:1}', '.box{scroll-margin-left:1px;scroll-margin-inline-start:9px;future-paint:1}'];
for (const source of [...Array.from(names, p => `.box{${p}:initial}.box{${p}:var(--v)}`), ...combinations]) {
  assert.deepEqual(compile(next, source), compile(old, source), source);
}
console.log(`${names.size} names, ${names.size ** 2} ordered property pairs and ${combinations.length} combined modules match the baseline.`);
