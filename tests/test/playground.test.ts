import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  adapterTitles,
  compilerTitle,
  fixtureTitle
} from '../../examples/playground/presentation.js';

describe('MVP playground catalog', () => {
  it('serves existing native fixtures and explicitly separate Compiler-only cases through Vite', async () => {
    const server = await createServer({
      configFile: fileURLToPath(
        new URL('../../examples/playground/vite.config.ts', import.meta.url)
      ),
      logLevel: 'silent',
      server: { middlewareMode: true }
    });
    try {
      const { default: fixtures } = await server.ssrLoadModule('virtual:reference-fixtures');
      expect(fixtures).toHaveLength(133);
      const labels = fixtures.map(fixtureTitle);
      expect(new Set(labels).size).toBe(fixtures.length);
      expect(
        fixtures.every(
          (fixture: { name: string; family: string }) =>
            !fixtureTitle(fixture).includes(fixture.name)
        )
      ).toBe(true);
      expect(
        fixtures.some((fixture: { name: string }) => fixture.name === 'ownership-module-isolation')
      ).toBe(true);
      const { default: cases } = await server.ssrLoadModule('virtual:playground-compiler');
      expect(cases).toHaveLength(57);
      for (const id of [
        'effect-box-shadow',
        'zero-config-media',
        'universal-unknown-property',
        'coactive-states'
      ]) {
        const entry = cases.find((item: { id: string }) => item.id === id);
        expect(entry.module.compilationMode).toBe('atomic');
        expect(entry.module.fallbackReasons).toEqual([]);
        expect(entry.diagnostics).toEqual([]);
        expect(entry.snapshot.manifest.preservedRules).toEqual([]);
      }
      const globalCase = cases.find((item: { id: string }) => item.id === 'bare-tags-and-global');
      expect(globalCase.module.compilationMode).toBe('atomic');
      expect(globalCase.diagnostics).toEqual([]);
      expect(globalCase.snapshot.manifest.preservedRules).toHaveLength(1);
      expect(globalCase.snapshot.manifest.rules).toHaveLength(2);
      expect(new Set(cases.map(compilerTitle)).size).toBe(cases.length);
      expect(cases.every((entry: { level: string }) => entry.level === 'compiler-only')).toBe(true);
      expect(cases.find((entry: { id: string }) => entry.id === 'pseudo-before').committed).toBe(
        true
      );
      expect(
        cases.find((entry: { id: string }) => entry.id === 'syntax-error-rollback').committed
      ).toBe(false);
      expect(
        cases.find((entry: { id: string }) => entry.id === 'session-lifecycle').lifecycle.checks
      ).toEqual({
        sharedRule: true,
        firstOwnerRemoval: true,
        rollback: true,
        noStaleRed: true,
        converged: true,
        finalCleanup: true
      });
      for (const pseudo of [
        'before',
        'after',
        'placeholder',
        'marker',
        'file-selector-button',
        'backdrop',
        'first-line',
        'first-letter',
        'selection'
      ]) {
        expect(cases.some((entry: { id: string }) => entry.id === `pseudo-${pseudo}`)).toBe(true);
      }
      for (const state of [
        'hover',
        'focus',
        'focus-visible',
        'focus-within',
        'active',
        'disabled',
        'checked'
      ]) {
        expect(cases.some((entry: { id: string }) => entry.id === `state-${state}`)).toBe(true);
        expect(cases.some((entry: { id: string }) => entry.id === `ancestor-${state}`)).toBe(true);
      }
      const { default: adapter } = await server.ssrLoadModule('virtual:playground-adapter');
      expect(adapter).toHaveLength(11);
      expect(
        adapter.every((entry: { id: string }) => typeof adapterTitles[entry.id] === 'string')
      ).toBe(true);
      expect(adapter.find((entry: { id: string }) => entry.id === 'direct').code).not.toContain(
        '$class'
      );
      expect(adapter.find((entry: { id: string }) => entry.id === 'direct').code).toContain(
        'className={"'
      );
      expect(
        adapter.find((entry: { id: string }) => entry.id === 'dynamic-index-error').diagnostics[0]
          .code
      ).toBe('GSS2002');
      expect(
        adapter.find((entry: { id: string }) => entry.id === 'unknown-path').diagnostics[0].code
      ).toBe('GSS2001');
      const mixing = adapter.find((entry: { id: string }) => entry.id === 'cross-module-warning');
      expect(mixing.diagnostics).toMatchObject([{ code: 'GSS2107', severity: 'warning' }]);
      expect(mixing.source).toContain("[styles.card, other.badge].join(' ')");
      expect(mixing.code).not.toContain('$class');
      expect(
        adapter.find((entry: { id: string }) => entry.id === 'conditional-alias').code
      ).toContain('active ? "');
    } finally {
      await server.close();
    }
  });
});
