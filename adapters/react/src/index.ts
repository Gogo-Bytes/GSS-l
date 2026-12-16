import type { GssSourceAdapter } from '@gss-l/compiler';
import type { Binding } from '@babel/traverse';
import type * as t from '@babel/types';
import MagicString, { type SourceMap } from 'magic-string';
import {
  isRuntimeGssImport,
  parseReactSource,
  type ConstScopeAlias,
  type ProvenanceEntry
} from './ast-helpers.js';
import { checkCrossModuleClassComposition } from './cross-module-check.js';
import {
  collectImportedStyleModules,
  discoverScopeAliases,
  inlineStaticStyleReferences,
  stripRuntimeStyleImports
} from './style-inliner.js';

export type ReactScopeNodeSchema = {
  selfClassName?: string;
  targets: Readonly<Record<string, ReactScopeNodeSchema>>;
};

export type ReactScopeSchema = {
  moduleId?: string;
  exports: Readonly<Record<string, ReactScopeNodeSchema>>;
};

export type ReactGssDiagnostic = {
  code: string;
  severity: 'error' | 'warning';
  phase: 'transform';
  message: string;
  id: string;
  reason: string;
  suggestion?: string;
  range?: { start: number; end: number };
};

export type TransformReactGssUsageInput = {
  id: string;
  source: string;
  resolveScopeSchema(importId: string): ReactScopeSchema | undefined;
};

export type TransformReactGssUsageResult = {
  code: string;
  map: SourceMap;
  diagnostics: readonly ReactGssDiagnostic[];
};

export function react(): GssSourceAdapter {
  return {
    supports: (id) => /\.[cm]?[jt]sx?$/.test(id),
    discoverImports({ id, source }) {
      // O(1) lexical pre-filter avoids parsing ASTs for 90%+ of files without .gss references.
      if (!source.includes('.gss')) {
        return [];
      }
      const ast = parseReactSource(id, source);
      return [...new Set(ast.program.body.filter(isRuntimeGssImport).map((n) => n.source.value))];
    },
    transform: transformReactGssUsage
  };
}

export function transformReactGssUsage(
  input: TransformReactGssUsageInput
): TransformReactGssUsageResult {
  const output = new MagicString(input.source);
  if (!input.source.includes('.gss')) {
    return {
      code: input.source,
      map: output.generateMap({ source: input.id, includeContent: true, hires: true }),
      diagnostics: []
    };
  }

  const ast = parseReactSource(input.id, input.source);
  const diagnostics: ReactGssDiagnostic[] = [];
  const importedModules = collectImportedStyleModules(ast, input, diagnostics);

  if (importedModules.size === 0) {
    return {
      code: output.toString(),
      map: output.generateMap({ source: input.id, includeContent: true, hires: true }),
      diagnostics
    };
  }

  const constScopeAliases = new Map<Binding, ConstScopeAlias>();
  const mutableScopeBindings = new Set<Binding>();
  discoverScopeAliases(ast, importedModules, constScopeAliases, mutableScopeBindings);

  const provenance = new WeakMap<t.Node, ProvenanceEntry>();
  const replacedNodes = new WeakSet<t.Node>();
  inlineStaticStyleReferences(
    ast,
    input.id,
    output,
    importedModules,
    constScopeAliases,
    mutableScopeBindings,
    provenance,
    replacedNodes,
    diagnostics
  );

  checkCrossModuleClassComposition(ast, input.id, provenance, constScopeAliases, diagnostics);

  // Retain side-effect CSS imports so bundlers keep dependency edges without JS runtime bindings.
  stripRuntimeStyleImports(output, importedModules);

  return {
    code: output.toString(),
    map: output.generateMap({ source: input.id, includeContent: true, hires: true }),
    diagnostics
  };
}
