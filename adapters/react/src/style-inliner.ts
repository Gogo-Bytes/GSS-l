import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type MagicString from 'magic-string';
import {
  diagnosticRange,
  extractMemberChain,
  isInsideTypePosition,
  isParentMemberObject,
  isRuntimeGssImport,
  isWriteTarget,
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
  const visited = new Set<Binding>();

  function discover(binding: Binding) {
    const { path } = binding;
    if (
      visited.has(binding) ||
      !path.isVariableDeclarator() ||
      !t.isIdentifier(path.node.id) ||
      !path.node.init
    ) {
      return;
    }
    visited.add(binding);
    const init = unwrapTsExpression(path.node.init);
    const chain = extractMemberChain(init);
    if (!chain?.rootIdentifier || chain.dynamicNode || chain.segments.at(-1) === '$class') {
      return;
    }
    const root = path.scope.getBinding(chain.rootIdentifier.name);
    if (!root) {
      return;
    }
    // A closure can reference a binding declared later in the outer scope.
    discover(root);
    const parent = constScopeAliases.get(root);
    const moduleInfo = parent?.moduleInfo ?? importedModules.get(root.path.node);
    if (!moduleInfo) {
      return;
    }
    if (binding.kind !== 'const' || !binding.constant) {
      mutableScopeBindings.add(binding);
      return;
    }
    const prefixPath = [...(parent?.prefixPath ?? []), ...chain.segments];
    constScopeAliases.set(binding, { moduleInfo, prefixPath });
  }

  traverse(ast, {
    VariableDeclarator(path) {
      const binding = t.isIdentifier(path.node.id) && path.scope.getBinding(path.node.id.name);
      if (binding) {
        discover(binding);
      }
    }
  });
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
  const moduleAliases = new Map<t.VariableDeclaration, ImportedStyleModule>();
  traverse(ast, {
    VariableDeclaration(path) {
      const [declaration] = path.node.declarations;
      if (
        path.node.declarations.length !== 1 ||
        !declaration ||
        !t.isIdentifier(declaration.id) ||
        path.parentPath.isExportNamedDeclaration()
      ) {
        return;
      }
      const binding = path.scope.getBinding(declaration.id.name);
      const alias = binding && constScopeAliases.get(binding);
      if (alias?.prefixPath.length === 0) {
        moduleAliases.set(path.node, alias.moduleInfo);
        path.skip();
      }
    },
    'MemberExpression|OptionalMemberExpression'(path) {
      inlineMemberStylePath(path, ctx);
    },
    'Identifier|JSXIdentifier'(path) {
      if (
        path.isIdentifier() ||
        (path.isJSXIdentifier() && !path.findParent((parent) => parent.isJSXClosingElement()))
      ) {
        handleBareStyleIdentifier(path, ctx);
      }
    }
  });
  for (const [declaration, mod] of moduleAliases) {
    const range = readNodeRange(declaration);
    if (mod.canStripBinding && range) {
      output.remove(range.start, range.end);
    }
  }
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
    return;
  }

  const directMod = ctx.importedModules.get(rootBinding.path.node);
  const aliasMod = ctx.constScopeAliases.get(rootBinding);
  const mod = directMod ?? aliasMod?.moduleInfo;
  if (!mod) {
    return;
  }

  const write = isWriteTarget(path);
  if (write || chain.dynamicNode) {
    mod.canStripBinding = false;
    ctx.diagnostics.push({
      code: 'GSS2002',
      severity: 'error',
      phase: 'transform',
      id: ctx.id,
      reason: 'dynamic-style-access',
      message: write
        ? 'GSS style paths are read-only and cannot be assigned, updated or deleted.'
        : `Dynamic style path access on '${mod.specifierPath}' is not supported in zero-runtime mode.`,
      suggestion: write
        ? 'Assign the class string to a local variable before changing it.'
        : 'Use static paths (e.g. active ? styles.primary : styles.secondary) or static string keys (styles["card-header"]).',
      ...diagnosticRange(chain.dynamicNode ?? path.node)
    });
    return;
  }

  const names = [...(aliasMod?.prefixPath ?? []), ...chain.segments];
  inlineResolvedPath(ctx, path.node, mod, names);
  path.skip();
}

function inlineResolvedPath(
  ctx: StyleInlinerContext,
  node: t.Node,
  mod: ImportedStyleModule,
  names: string[]
) {
  const resolved = resolvePathWithClassSuffix(mod.schema, names);
  const range = readNodeRange(node);

  if (!resolved) {
    if (range) {
      ctx.output.overwrite(range.start, range.end, '""');
    }
    ctx.provenance.set(node, { known: false });
    ctx.diagnostics.push({
      code: 'GSS2001',
      severity: 'warning',
      phase: 'transform',
      id: ctx.id,
      reason: 'unknown-style-path',
      message: `Unknown GSS style path '${names.join('.')}' in ${mod.specifierPath}; replaced with "".`,
      suggestion: `Check class names defined in ${mod.specifierPath}.`,
      ...diagnosticRange(node)
    });
    return;
  }

  if (range) {
    ctx.output.overwrite(range.start, range.end, JSON.stringify(resolved.selfClassName ?? ''));
  }
  ctx.provenance.set(node, {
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

function handleBareStyleIdentifier(
  path: NodePath<t.Identifier | t.JSXIdentifier>,
  ctx: StyleInlinerContext
): void {
  if (!path.isReferencedIdentifier() && !isWriteTarget(path)) {
    return;
  }
  const binding = path.scope.getBinding(path.node.name);
  if (!binding) {
    return;
  }

  const alias = ctx.constScopeAliases.get(binding);
  const directMod =
    alias?.prefixPath.length === 0 ? alias.moduleInfo : ctx.importedModules.get(binding.path.node);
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
  if (isParentMemberObject(path)) {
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
