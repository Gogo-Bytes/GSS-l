import type { GssSourceAdapter } from '@gss-l/compiler';
import type { Binding } from '@babel/traverse';
import * as t from '@babel/types';
import MagicString, { type SourceMap } from 'magic-string';
import {
  diagnosticRange,
  extractMemberChain,
  findOutermostMemberChain,
  isInsideTypePosition,
  isParentMemberObject,
  isRuntimeGssImport,
  parseReactSource,
  readNodeRange,
  resolveScopePath,
  traverse,
  unwrapTsExpression,
  type ConstScopeAlias,
  type ImportedStyleModule,
  type ProvenanceEntry
} from './ast-helpers.js';
import { checkCrossModuleClassComposition } from './cross-module-check.js';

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

function collectImportedStyleModules(
  ast: t.File,
  input: TransformReactGssUsageInput,
  diagnostics: ReactGssDiagnostic[]
): Map<t.Node, ImportedStyleModule> {
  const importedModules = new Map<t.Node, ImportedStyleModule>();
  for (const node of ast.program.body.filter(isRuntimeGssImport)) {
    const specifierPath = node.source.value;
    const schema = input.resolveScopeSchema(specifierPath);
    if (!schema) {
      diagnostics.push({
        code: 'GSS2106',
        severity: 'error',
        phase: 'transform',
        id: input.id,
        message: `Missing GSS ScopeSchema for ${specifierPath}.`,
        reason: 'missing-scope-schema',
        suggestion: 'Compile the imported stylesheet successfully before source transformation.',
        ...diagnosticRange(node)
      });
      continue;
    }
    const moduleInfo: ImportedStyleModule = {
      importDecl: node,
      specifierPath,
      schema,
      canStripBinding: node.specifiers.length > 0
    };
    for (const spec of node.specifiers) {
      if (t.isImportDefaultSpecifier(spec) || t.isImportNamespaceSpecifier(spec)) {
        importedModules.set(spec, moduleInfo);
      } else {
        moduleInfo.canStripBinding = false;
      }
    }
  }
  return importedModules;
}

function discoverScopeAliases(
  ast: t.File,
  importedModules: ReadonlyMap<t.Node, ImportedStyleModule>,
  constScopeAliases: Map<Binding, ConstScopeAlias>,
  mutableScopeBindings: Set<Binding>
): void {
  traverse(ast, {
    VariableDeclarator(path) {
      if (!t.isIdentifier(path.node.id) || !path.node.init) {
        return;
      }
      const binding = path.scope.getBinding(path.node.id.name);
      if (!binding) {
        return;
      }
      const init = unwrapTsExpression(path.node.init);

      if (t.isIdentifier(init)) {
        const targetBinding = path.scope.getBinding(init.name);
        const mod = targetBinding && importedModules.get(targetBinding.path.node);
        if (mod) {
          if (binding.kind === 'const' && binding.constant) {
            constScopeAliases.set(binding, { moduleInfo: mod, prefixPath: [] });
          } else {
            mutableScopeBindings.add(binding);
          }
        }
        return;
      }

      const chain = extractMemberChain(init);
      if (!chain?.rootIdentifier || chain.dynamicNode) {
        return;
      }
      const rootBinding = path.scope.getBinding(chain.rootIdentifier.name);
      const mod = rootBinding && importedModules.get(rootBinding.path.node);
      const parentAlias = rootBinding && constScopeAliases.get(rootBinding);
      const resolvedMod = mod ?? parentAlias?.moduleInfo;
      if (!resolvedMod) {
        return;
      }

      const fullSegments = [...(parentAlias?.prefixPath ?? []), ...chain.segments];
      if (fullSegments.at(-1) === '$class') {
        return;
      }

      if (binding.kind === 'const' && binding.constant) {
        constScopeAliases.set(binding, {
          moduleInfo: resolvedMod,
          prefixPath: fullSegments
        });
      } else {
        mutableScopeBindings.add(binding);
      }
    }
  });
}

function inlineStaticStyleReferences(
  ast: t.File,
  id: string,
  output: MagicString,
  importedModules: ReadonlyMap<t.Node, ImportedStyleModule>,
  constScopeAliases: ReadonlyMap<Binding, ConstScopeAlias>,
  mutableScopeBindings: ReadonlySet<Binding>,
  provenance: WeakMap<t.Node, ProvenanceEntry>,
  replacedNodes: WeakSet<t.Node>,
  diagnostics: ReactGssDiagnostic[]
): void {
  traverse(ast, {
    'MemberExpression|OptionalMemberExpression'(path) {
      if (isInsideTypePosition(path)) {
        return;
      }
      if (isParentMemberObject(path)) {
        return;
      }

      const chain = extractMemberChain(path.node);
      if (!chain?.rootIdentifier) {
        return;
      }
      const rootBinding = path.scope.getBinding(chain.rootIdentifier.name);
      if (!rootBinding) {
        return;
      }

      if (mutableScopeBindings.has(rootBinding)) {
        diagnostics.push({
          code: 'GSS2002',
          severity: 'error',
          phase: 'transform',
          id,
          reason: 'dynamic-style-access',
          message: `Cannot access nested style path '.${chain.segments.join('.')}' on mutable variable '${chain.rootIdentifier.name}' in zero-runtime mode.`,
          suggestion: 'Use an immutable const alias or select the full style path directly.',
          ...diagnosticRange(path.node)
        });
        replacedNodes.add(path.node);
        return;
      }

      const directMod = importedModules.get(rootBinding.path.node);
      const aliasMod = constScopeAliases.get(rootBinding);
      const mod = directMod ?? aliasMod?.moduleInfo;
      if (!mod) {
        return;
      }

      if (chain.dynamicNode) {
        mod.canStripBinding = false;
        diagnostics.push({
          code: 'GSS2002',
          severity: 'error',
          phase: 'transform',
          id,
          reason: 'dynamic-style-access',
          message: `Dynamic style path access on '${mod.specifierPath}' is not supported in zero-runtime mode.`,
          suggestion:
            'Use static paths (e.g. active ? styles.primary : styles.secondary) or static string keys (styles["card-header"]).',
          ...diagnosticRange(chain.dynamicNode)
        });
        replacedNodes.add(path.node);
        return;
      }

      const names = [...(aliasMod?.prefixPath ?? []), ...chain.segments];
      let resolved = resolveScopePath(mod.schema, names);
      if (!resolved && names.length > 1 && names.at(-1) === '$class') {
        names.pop();
        resolved = resolveScopePath(mod.schema, names);
      }

      if (!resolved) {
        const range = readNodeRange(path.node);
        if (range) {
          output.overwrite(range.start, range.end, '""');
        }
        replacedNodes.add(path.node);
        provenance.set(path.node, { known: false });
        diagnostics.push({
          code: 'GSS2001',
          severity: 'warning',
          phase: 'transform',
          id,
          reason: 'unknown-style-path',
          message: `Unknown GSS style path '${names.join('.')}' in ${mod.specifierPath}; replaced with "".`,
          suggestion: `Check class names defined in ${mod.specifierPath}.`,
          ...diagnosticRange(path.node)
        });
        return;
      }

      const inlinedLiteral = JSON.stringify(resolved.selfClassName ?? '');
      const range = readNodeRange(path.node);
      if (range) {
        output.overwrite(range.start, range.end, inlinedLiteral);
      }
      replacedNodes.add(path.node);
      provenance.set(path.node, {
        known: true,
        ...(mod.schema.moduleId ? { moduleId: mod.schema.moduleId } : {})
      });
    },

    Identifier(path) {
      if (!path.isReferencedIdentifier()) {
        return;
      }
      const binding = path.scope.getBinding(path.node.name);
      if (!binding) {
        return;
      }

      const directMod = importedModules.get(binding.path.node);
      if (!directMod) {
        return;
      }

      // Inside TypeScript `typeof styles.card`: replace `typeof styles...` with `string` so stripping `styles` import stays valid TS!
      const typeQuery = path.findParent((p) => p.isTSTypeQuery());
      if (typeQuery) {
        const range = readNodeRange(typeQuery.node);
        if (range && !replacedNodes.has(typeQuery.node)) {
          output.overwrite(range.start, range.end, 'string');
          replacedNodes.add(typeQuery.node);
        }
        return;
      }
      if (isInsideTypePosition(path)) {
        directMod.canStripBinding = false;
        return;
      }
      if (findOutermostMemberChain(path)) {
        return;
      }

      // Allow `const s = styles` ONLY if `s` itself is never leaked as a bare object.
      if (
        path.parentPath.isVariableDeclarator() &&
        path.parentPath.node.init === path.node &&
        t.isIdentifier(path.parentPath.node.id)
      ) {
        const aliasBinding = path.scope.getBinding(path.parentPath.node.id.name);
        if (aliasBinding && constScopeAliases.get(aliasBinding)?.prefixPath.length === 0) {
          const allRefsAreMembers = aliasBinding.referencePaths.every((ref) =>
            Boolean(findOutermostMemberChain(ref))
          );
          if (allRefsAreMembers && path.parentPath.parentPath.isVariableDeclaration()) {
            const decl = path.parentPath.parentPath;
            const range = readNodeRange(decl.node);
            if (decl.node.declarations.length === 1 && range) {
              output.remove(range.start, range.end);
              return;
            }
          }
        }
      }

      directMod.canStripBinding = false;
      diagnostics.push({
        code: 'GSS2002',
        severity: 'error',
        phase: 'transform',
        id,
        reason: 'dynamic-style-access',
        message: `Bare GSS style object '${path.node.name}' cannot be used as a runtime value in zero-runtime mode.`,
        suggestion: `Select a static style path such as ${path.node.name}.card.`,
        ...diagnosticRange(path.node)
      });
    }
  });
}

function stripRuntimeStyleImports(
  output: MagicString,
  importedModules: ReadonlyMap<t.Node, ImportedStyleModule>
): void {
  const processedDecls = new Set<t.ImportDeclaration>();
  for (const mod of importedModules.values()) {
    if (!mod.canStripBinding || processedDecls.has(mod.importDecl)) {
      continue;
    }
    processedDecls.add(mod.importDecl);
    const range = readNodeRange(mod.importDecl);
    if (range) {
      output.overwrite(range.start, range.end, `import ${JSON.stringify(mod.specifierPath)};`);
    }
  }
}
