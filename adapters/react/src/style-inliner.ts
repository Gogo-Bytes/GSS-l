import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type MagicString from 'magic-string';
import {
  diagnosticRange,
  extractMemberChain,
  findOutermostMemberChain,
  isInsideTypePosition,
  isParentMemberObject,
  isRuntimeGssImport,
  readNodeRange,
  resolveScopePath,
  traverse,
  unwrapTsExpression,
  type ConstScopeAlias,
  type ImportedStyleModule,
  type ProvenanceEntry
} from './ast-helpers.js';
import type { ReactGssDiagnostic, TransformReactGssUsageInput } from './index.js';

export function collectImportedStyleModules(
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

export function discoverScopeAliases(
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
          recordAliasBinding(binding, mod, [], constScopeAliases, mutableScopeBindings);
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

      recordAliasBinding(
        binding,
        resolvedMod,
        fullSegments,
        constScopeAliases,
        mutableScopeBindings
      );
    }
  });
}

function recordAliasBinding(
  binding: Binding,
  moduleInfo: ImportedStyleModule,
  prefixPath: readonly string[],
  constScopeAliases: Map<Binding, ConstScopeAlias>,
  mutableScopeBindings: Set<Binding>
): void {
  if (binding.kind === 'const' && binding.constant) {
    constScopeAliases.set(binding, { moduleInfo, prefixPath });
  } else {
    mutableScopeBindings.add(binding);
  }
}

type StyleInlinerContext = {
  id: string;
  output: MagicString;
  importedModules: ReadonlyMap<t.Node, ImportedStyleModule>;
  constScopeAliases: ReadonlyMap<Binding, ConstScopeAlias>;
  mutableScopeBindings: ReadonlySet<Binding>;
  provenance: WeakMap<t.Node, ProvenanceEntry>;
  replacedNodes: WeakSet<t.Node>;
  diagnostics: ReactGssDiagnostic[];
};

export function inlineStaticStyleReferences(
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
  const ctx: StyleInlinerContext = {
    id,
    output,
    importedModules,
    constScopeAliases,
    mutableScopeBindings,
    provenance,
    replacedNodes,
    diagnostics
  };
  traverse(ast, {
    'MemberExpression|OptionalMemberExpression'(path) {
      inlineMemberStylePath(path, ctx);
    },
    Identifier(path) {
      handleBareStyleIdentifier(path, ctx);
    }
  });
}

function inlineMemberStylePath(path: NodePath<t.Node>, ctx: StyleInlinerContext): void {
  if (isInsideTypePosition(path) || isParentMemberObject(path)) {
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

  if (ctx.mutableScopeBindings.has(rootBinding)) {
    ctx.diagnostics.push({
      code: 'GSS2002',
      severity: 'error',
      phase: 'transform',
      id: ctx.id,
      reason: 'dynamic-style-access',
      message: `Cannot access nested style path '.${chain.segments.join('.')}' on mutable variable '${chain.rootIdentifier.name}' in zero-runtime mode.`,
      suggestion: 'Use an immutable const alias or select the full style path directly.',
      ...diagnosticRange(path.node)
    });
    ctx.replacedNodes.add(path.node);
    return;
  }

  const directMod = ctx.importedModules.get(rootBinding.path.node);
  const aliasMod = ctx.constScopeAliases.get(rootBinding);
  const mod = directMod ?? aliasMod?.moduleInfo;
  if (!mod) {
    return;
  }

  if (chain.dynamicNode) {
    mod.canStripBinding = false;
    ctx.diagnostics.push({
      code: 'GSS2002',
      severity: 'error',
      phase: 'transform',
      id: ctx.id,
      reason: 'dynamic-style-access',
      message: `Dynamic style path access on '${mod.specifierPath}' is not supported in zero-runtime mode.`,
      suggestion:
        'Use static paths (e.g. active ? styles.primary : styles.secondary) or static string keys (styles["card-header"]).',
      ...diagnosticRange(chain.dynamicNode)
    });
    ctx.replacedNodes.add(path.node);
    return;
  }

  const names = [...(aliasMod?.prefixPath ?? []), ...chain.segments];
  const resolved = resolvePathWithClassSuffix(mod.schema, names);
  const range = readNodeRange(path.node);

  if (!resolved) {
    if (range) {
      ctx.output.overwrite(range.start, range.end, '""');
    }
    ctx.replacedNodes.add(path.node);
    ctx.provenance.set(path.node, { known: false });
    ctx.diagnostics.push({
      code: 'GSS2001',
      severity: 'warning',
      phase: 'transform',
      id: ctx.id,
      reason: 'unknown-style-path',
      message: `Unknown GSS style path '${names.join('.')}' in ${mod.specifierPath}; replaced with "".`,
      suggestion: `Check class names defined in ${mod.specifierPath}.`,
      ...diagnosticRange(path.node)
    });
    return;
  }

  if (range) {
    ctx.output.overwrite(range.start, range.end, JSON.stringify(resolved.selfClassName ?? ''));
  }
  ctx.replacedNodes.add(path.node);
  ctx.provenance.set(path.node, {
    known: true,
    ...(mod.schema.moduleId ? { moduleId: mod.schema.moduleId } : {})
  });
}

function resolvePathWithClassSuffix(schema: ImportedStyleModule['schema'], names: string[]) {
  const resolved = resolveScopePath(schema, names);
  if (!resolved && names.length > 1 && names.at(-1) === '$class') {
    names.pop();
    return resolveScopePath(schema, names);
  }
  return resolved;
}

function handleBareStyleIdentifier(path: NodePath<t.Identifier>, ctx: StyleInlinerContext): void {
  if (!path.isReferencedIdentifier()) {
    return;
  }
  const binding = path.scope.getBinding(path.node.name);
  if (!binding) {
    return;
  }

  const directMod = ctx.importedModules.get(binding.path.node);
  if (!directMod) {
    return;
  }

  // Replace `typeof styles...` with `string` so stripping the runtime import keeps valid TS.
  const typeQuery = path.findParent((p) => p.isTSTypeQuery());
  if (typeQuery) {
    const range = readNodeRange(typeQuery.node);
    if (range && !ctx.replacedNodes.has(typeQuery.node)) {
      ctx.output.overwrite(range.start, range.end, 'string');
      ctx.replacedNodes.add(typeQuery.node);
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

  if (tryRemoveBareAliasDeclaration(path, ctx)) {
    return;
  }

  directMod.canStripBinding = false;
  ctx.diagnostics.push({
    code: 'GSS2002',
    severity: 'error',
    phase: 'transform',
    id: ctx.id,
    reason: 'dynamic-style-access',
    message: `Bare GSS style object '${path.node.name}' cannot be used as a runtime value in zero-runtime mode.`,
    suggestion: `Select a static style path such as ${path.node.name}.card.`,
    ...diagnosticRange(path.node)
  });
}

function tryRemoveBareAliasDeclaration(
  path: NodePath<t.Identifier>,
  ctx: StyleInlinerContext
): boolean {
  // Allow `const s = styles` only if `s` is never leaked as a bare object.
  if (
    !path.parentPath.isVariableDeclarator() ||
    path.parentPath.node.init !== path.node ||
    !t.isIdentifier(path.parentPath.node.id)
  ) {
    return false;
  }
  const aliasBinding = path.scope.getBinding(path.parentPath.node.id.name);
  if (!aliasBinding || ctx.constScopeAliases.get(aliasBinding)?.prefixPath.length !== 0) {
    return false;
  }
  const allRefsAreMembers = aliasBinding.referencePaths.every((ref) =>
    Boolean(findOutermostMemberChain(ref))
  );
  if (!allRefsAreMembers || !path.parentPath.parentPath.isVariableDeclaration()) {
    return false;
  }
  const decl = path.parentPath.parentPath;
  const range = readNodeRange(decl.node);
  if (decl.node.declarations.length !== 1 || !range) {
    return false;
  }
  ctx.output.remove(range.start, range.end);
  return true;
}

export function stripRuntimeStyleImports(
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
