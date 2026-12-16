/* global URL, process, window, console */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { chromium } from 'playwright';
import { checkViteHostCompatibility, checkViteSsgHydration } from './vite-host-check.mjs';
import { checkCurrentConditions } from './current-condition-check.mjs';
import { checkConservativeOutput } from './conservative-check.mjs';
import { checkDeclarationFallback } from './declaration-fallback-check.mjs';
import { checkViteMultipageLazy } from './vite-multipage-lazy-check.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const url = new URL('http://127.0.0.1:4178/');
const artifact = path.join(root, 'artifacts/browser-reference.json');
const controls = [
  'negativeControl',
  'pseudoNegativeControl',
  'conditionNegativeControl',
  'layerNegativeControl',
  'nestedLayerNegativeControl',
  'assetNegativeControl',
  'keyframesNegativeControl',
  'fontResetNegativeControl',
  'relationNegativeControl',
  'interleavedChainNegativeControl',
  'interleavedDepthNegativeControl',
  'interleavedPrefixNegativeControl',
  'interleavedGeneralPrefixNegativeControl',
  'interleavedGeneralRootNegativeControl',
  'interleavedChildRootNegativeControl',
  'interleavedChildPrefixNegativeControl',
  'crossLayerSpecificityNegativeControl',
  'hasSpecificityNegativeControl',
  'hasTypeListNegativeControl',
  'conditionalKeyframeNegativeControl',
  'externalAnchorNegativeControl',
  'externalAncestorNegativeControl',
  'externalMediaNegativeControl',
  'externalCompoundNegativeControl',
  'ownedExternalConditionNegativeControl',
  'ownedExternalRefinementNegativeControl',
  'externalObservationNegativeControl',
  'functionalExternalNegativeControl',
  'compatibilitySequenceNegativeControl',
  'compatibilityAssetNegativeControl',
  'compatibilityPropertyNegativeControl',
  'compatibilityFallbackMediaNegativeControl',
  'propertyInheritanceNegativeControl',
  'keywordKeyframeNegativeControl',
  'scopeSourceAliasNegativeControl',
  'externalTagAnchorNegativeControl',
  'externalAttributeNegativeControl',
  'externalAttributeEscapeNegativeControl'
];
// Keep dev mode out of the production builds below. Killing a pnpm wrapper can
// leave Vite holding its output pipes open on Linux, so own the CLI directly.
const vite = fileURLToPath(new URL('bin/vite.js', import.meta.resolve('vite/package.json')));
const server = spawn(
  process.execPath,
  [vite, 'browser', '--host', url.hostname, '--port', url.port, '--strictPort'],
  { cwd: path.join(root, 'tests'), stdio: ['ignore', 'pipe', 'pipe'] }
);
const closed = once(server, 'close');
let serverOutput = '';
for (const stream of [server.stdout, server.stderr]) {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    serverOutput += chunk;
  });
}
let browser;
try {
  // A successful HTTP probe alone could have reached another service on this port.
  const deadline = Date.now() + 30_000;
  while (!stripVTControlCharacters(serverOutput).includes(url.href)) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`Browser host exited early: ${serverOutput}`);
    }
    if (Date.now() > deadline) {
      throw new Error(`Browser host did not start: ${serverOutput}`);
    }
    await delay(100);
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  await page.goto(url.href, { waitUntil: 'load', timeout: 30_000 });
  await page.waitForFunction(
    () =>
      window.__GSS_REFERENCE_RESULT__?.status !== undefined &&
      window.__GSS_REFERENCE_RESULT__.status !== 'running',
    undefined,
    { timeout: 120_000 }
  );
  const result = await page.evaluate(() => window.__GSS_REFERENCE_RESULT__);
  let hostCompatibility;
  try {
    hostCompatibility = await checkViteHostCompatibility(browser);
  } catch (error) {
    hostCompatibility = { detected: false, error: String(error) };
  }
  let ssgHydration;
  try {
    ssgHydration = await checkViteSsgHydration(browser);
  } catch (error) {
    ssgHydration = { detected: false, error: String(error) };
  }
  let multipageLazy;
  try {
    multipageLazy = await checkViteMultipageLazy(browser);
  } catch (error) {
    multipageLazy = { detected: false, error: String(error) };
  }
  let declarationFallback;
  try {
    declarationFallback = await checkDeclarationFallback(browser);
  } catch (error) {
    declarationFallback = { detected: false, error: String(error) };
  }
  await checkCurrentConditions(browser);
  const conservative = await checkConservativeOutput(browser);
  await mkdir(path.dirname(artifact), { recursive: true });
  await writeFile(
    artifact,
    JSON.stringify(
      {
        result,
        hostCompatibility,
        ssgHydration,
        multipageLazy,
        declarationFallback,
        conservative,
        errors
      },
      null,
      2
    )
  );
  const comparisons = result.results?.reduce((sum, fixture) => sum + fixture.comparisons, 0);
  const readings =
    result.results?.flatMap(({ reference, atomic }) => [...reference, ...atomic]) ?? [];
  const attributionErrors = readings.filter(
    (reading) =>
      typeof reading.phase !== 'string' ||
      typeof reading.node !== 'string' ||
      typeof reading.moduleId !== 'string' ||
      !Array.isArray(reading.path) ||
      typeof reading.property !== 'string' ||
      typeof reading.subject !== 'string' ||
      typeof reading.value !== 'string' ||
      typeof reading.expected !== 'string'
  ).length;
  const failed =
    result.status !== 'passed' ||
    result.results?.length !== 133 ||
    comparisons !== 1304 ||
    attributionErrors > 0 ||
    result.results.some(
      (fixture) =>
        fixture.comparisons <= 0 || fixture.differences.length || fixture.expectedFailures.length
    ) ||
    controls.some((key) => result[key]?.detected !== true) ||
    result.hasSpecificityDedup?.negativeControl?.detected !== true ||
    result.hasSpecificityDedup?.fixtures?.some((fixture) => fixture.differences.length) ||
    errors.length ||
    hostCompatibility.detected !== true ||
    hostCompatibility.resourceDetected !== true ||
    hostCompatibility.fallbackDetected !== true ||
    hostCompatibility.keyframesDetected !== true ||
    hostCompatibility.pageErrors?.length ||
    ssgHydration.detected !== true ||
    ssgHydration.pageErrors?.length ||
    multipageLazy.detected !== true ||
    multipageLazy.baselineDetected !== true ||
    multipageLazy.controlDetected !== true ||
    multipageLazy.hydrationControlDetected !== true ||
    multipageLazy.stateControlDetected !== true ||
    declarationFallback.detected !== true;
  if (failed) {
    throw new Error(
      `Browser oracle gate failed: status=${result.status}, fixtures=${result.results?.length}, comparisons=${comparisons}, attributionErrors=${attributionErrors}, errors=${errors.length}, host=${hostCompatibility.error ?? hostCompatibility.detected}, ssg=${ssgHydration.error ?? ssgHydration.detected}, multipage=${multipageLazy.error ?? multipageLazy.detected}, declarationFallback=${declarationFallback.error ?? declarationFallback.detected}. See ${artifact}`
    );
  }
  console.log(
    `Browser oracle passed: ${result.results.length} fixtures, ${comparisons} comparisons, ${controls.length} controls; Vite host artifact/three controls, SSG hydration/controls and multipage lazy/hydration/state controls passed; declaration fallback native/pixel comparisons and two controls passed. ${artifact}`
  );
} finally {
  try {
    await browser?.close();
  } finally {
    server.kill('SIGTERM');
    await closed;
  }
}
