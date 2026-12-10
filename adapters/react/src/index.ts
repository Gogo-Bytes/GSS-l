import type { GssSourceAdapter } from '@gss-l/compiler';
import { parse } from '@babel/parser';
import traverseModule, {
  type Binding,
  type NodePath,
  type TraverseOptions
} from '@babel/traverse';
import * as t from '@babel/types';
import MagicString, { type SourceMap } from 'magic-string';

const traverse = (
  typeof traverseModule === 'function' ? traverseModule : traverseModule.default
) as unknown as (node: t.Node, options?: TraverseOptions) => void;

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

function parseReactSource(id: string, source: string) {
  return parse(source, {
    sourceType: 'module',
    sourceFilename: id,
    plugins: /\.[cm]?ts$/.test(id) ? ['typescript'] : ['typescript', 'jsx']
  });
}

function isRuntimeGssImport(node: t.Node): node is t.ImportDeclaration {
  return (
    t.isImportDeclaration(node) &&
    node.importKind !== 'type' &&
    node.source.value.endsWith('.gss')
  );
}

export function react(): GssSourceAdapter {
  return {
    supports: (id) => /\.[cm]?[jt]sx?$/.test(id),
    discoverImports({ id, source }) {
      // O(1) lexical pre-filter avoids parsing ASTs for 90%+ of files without .gss references.
      if (!source.includes('.gss')) return [];
      const ast = parseReactSource(id, source);
      return [
        ...new Set(ast.program.body.filter(isRuntimeGssImport).map((n) => n.source.value))
      ];
    },
    transform: transformReactGssUsage
  };
}

function diagnosticRange(node: t.Node): Pick<ReactGssDiagnostic, 'range'> {
  if (node.start == null || node.end == null) return {};
  return { range: { start: node.start, end: node.end } };
}

type ImportedStyleModule = {
  importDecl: t.ImportDeclaration;
  specifierPath: string;
  schema: ReactScopeSchema;
  canStripBinding: boolean;
};

type ConstScopeAlias = {
  moduleInfo: ImportedStyleModule;
  prefixPath: readonly string[];
};

type ProvenanceEntry = {
  moduleId?: string;
  known: boolean;
};

function unwrapTsExpression(expr: t.Expression | t.Super): t.Expression | t.Super {
  let current = expr;
  while (
    t.isTSAsExpression(current) ||
    t.isTSTypeAssertion(current) ||
    t.isTSNonNullExpression(current) ||
    t.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function readStaticPropertyName(member: t.MemberExpression | t.OptionalMemberExpression): {
  name?: string;
  dynamic: boolean;
} {
  if (!member.computed && t.isIdentifier(member.property)) {
    return { name: member.property.name, dynamic: false };
  }
  if (member.computed) {
    if (t.isStringLiteral(member.property)) {
      return { name: member.property.value, dynamic: false };
    }
    if (
      t.isTemplateLiteral(member.property) &&
      member.property.expressions.length === 0 &&
      member.property.quasis.length === 1
    ) {
      return {
        name: member.property.quasis[0]!.value.cooked ?? member.property.quasis[0]!.value.raw,
        dynamic: false
      };
    }
    return { dynamic: true };
  }
  return { dynamic: true };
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

  if (importedModules.size === 0) {
    return {
      code: output.toString(),
      map: output.generateMap({ source: input.id, includeContent: true, hires: true }),
      diagnostics
    };
  }

  // Track immutable `const sub = styles.card` scope aliases so `sub.title` can also fold statically,
  // and detect mutable `let sub = styles.card; sub.title` member accesses.
  const constScopeAliases = new Map<Binding, ConstScopeAlias>();
  const mutableScopeBindings = new Set<Binding>();
  const provenance = new WeakMap<t.Node, ProvenanceEntry>();
  const replacedNodes = new WeakSet<t.Node>();

  function extractChain(expr: t.Node): {
    rootIdentifier?: t.Identifier;
    segments: string[];
    dynamicNode?: t.Node;
  } | null {
    if (!t.isMemberExpression(expr) && !t.isOptionalMemberExpression(expr)) {
      return null;
    }
    const segments: string[] = [];
    let current: t.Expression | t.Super = expr;
    let dynamicNode: t.Node | undefined;

    while (t.isMemberExpression(current) || t.isOptionalMemberExpression(current)) {
      const prop = readStaticPropertyName(current);
      if (prop.dynamic) {
        dynamicNode = current;
      } else if (prop.name !== undefined) {
        segments.unshift(prop.name);
      }
      current = unwrapTsExpression(current.object);
    }

    if (!t.isIdentifier(current)) {
      return null;
    }
    return {
      rootIdentifier: current,
      segments,
      ...(dynamicNode ? { dynamicNode } : {})
    };
  }

  // Pass 1: Discover `const` / `let` aliases initialized directly from an imported GSS module
  // (e.g. `const card = styles.card;` or `const s = styles;`).
  traverse(ast, {
    VariableDeclarator(path) {
      if (!t.isIdentifier(path.node.id) || !path.node.init) return;
      const binding = path.scope.getBinding(path.node.id.name);
      if (!binding) return;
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

      const chain = extractChain(init);
      if (!chain?.rootIdentifier || chain.dynamicNode) return;
      const rootBinding = path.scope.getBinding(chain.rootIdentifier.name);
      const mod = rootBinding && importedModules.get(rootBinding.path.node);
      const parentAlias = rootBinding && constScopeAliases.get(rootBinding);
      const resolvedMod = mod ?? parentAlias?.moduleInfo;
      if (!resolvedMod) return;

      const fullSegments = [...(parentAlias?.prefixPath ?? []), ...chain.segments];
      if (fullSegments.at(-1) === '$class') return;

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

  function isParentMemberObject(path: NodePath): boolean {
    const parent = path.parent;
    if (
      (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) &&
      parent.object === path.node
    ) {
      return true;
    }
    if (
      t.isTSAsExpression(parent) ||
      t.isTSTypeAssertion(parent) ||
      t.isTSNonNullExpression(parent) ||
      t.isParenthesizedExpression(parent)
    ) {
      return isParentMemberObject(path.parentPath!);
    }
    return false;
  }

  function isInsideTypePosition(path: NodePath): boolean {
    return Boolean(
      path.findParent(
        (p) =>
          p.isTSType() ||
          p.isTSTypeAnnotation() ||
          p.isTSTypeAliasDeclaration() ||
          p.isTSInterfaceDeclaration()
      )
    );
  }

  // Pass 2: Inline all static style path chains to string literals, report unknown paths (warning) & dynamic paths (error),
  // and check cross-module JSX className composition.
  traverse(ast, {
    'MemberExpression|OptionalMemberExpression'(path) {
      if (isInsideTypePosition(path)) return;
      if (isParentMemberObject(path)) return;

      const chain = extractChain(path.node);
      if (!chain?.rootIdentifier) return;
      const rootBinding = path.scope.getBinding(chain.rootIdentifier.name);
      if (!rootBinding) return;

      if (mutableScopeBindings.has(rootBinding)) {
        diagnostics.push({
          code: 'GSS2002',
          severity: 'error',
          phase: 'transform',
          id: input.id,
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
      if (!mod) return;

      if (chain.dynamicNode) {
        mod.canStripBinding = false;
        diagnostics.push({
          code: 'GSS2002',
          severity: 'error',
          phase: 'transform',
          id: input.id,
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
        if (path.node.start != null && path.node.end != null) {
          output.overwrite(path.node.start, path.node.end, '""');
        }
        replacedNodes.add(path.node);
        provenance.set(path.node, { known: false });
        diagnostics.push({
          code: 'GSS2001',
          severity: 'warning',
          phase: 'transform',
          id: input.id,
          reason: 'unknown-style-path',
          message: `Unknown GSS style path '${names.join('.')}' in ${mod.specifierPath}; replaced with "".`,
          suggestion: `Check class names defined in ${mod.specifierPath}.`,
          ...diagnosticRange(path.node)
        });
        return;
      }

      const inlinedLiteral = JSON.stringify(resolved.selfClassName ?? '');
      if (path.node.start != null && path.node.end != null) {
        output.overwrite(path.node.start, path.node.end, inlinedLiteral);
      }
      replacedNodes.add(path.node);
      provenance.set(path.node, {
        known: true,
        ...(mod.schema.moduleId ? { moduleId: mod.schema.moduleId } : {})
      });
    },

    Identifier(path) {
      if (!path.isReferencedIdentifier()) return;
      const binding = path.scope.getBinding(path.node.name);
      if (!binding) return;

      const directMod = importedModules.get(binding.path.node);
      if (directMod) {
        // Inside TypeScript `typeof styles.card`: replace `typeof styles...` with `string` so stripping `styles` import stays valid TS!
        const typeQuery = path.findParent((p) => p.isTSTypeQuery());
        if (typeQuery) {
          if (typeQuery.node.start != null && typeQuery.node.end != null && !replacedNodes.has(typeQuery.node)) {
            output.overwrite(typeQuery.node.start, typeQuery.node.end, 'string');
            replacedNodes.add(typeQuery.node);
          }
          return;
        }
        if (isInsideTypePosition(path)) {
          directMod.canStripBinding = false;
          return;
        }
        // Check if this identifier is the root of a MemberExpression that was handled above.
        const topMember = findOutermostMemberChain(path);
        if (topMember) return;

        // Allow `const s = styles` ONLY if `s` itself is never leaked as a bare object.
        if (
          path.parentPath.isVariableDeclarator() &&
          path.parentPath.node.init === path.node &&
          t.isIdentifier(path.parentPath.node.id)
        ) {
          const aliasBinding = path.scope.getBinding(path.parentPath.node.id.name);
          if (aliasBinding && constScopeAliases.get(aliasBinding)?.prefixPath.length === 0) {
            // Check if every reference to `s` is a member chain!
            const allRefsAreMembers = aliasBinding.referencePaths.every((ref) =>
              Boolean(findOutermostMemberChain(ref))
            );
            if (allRefsAreMembers && path.parentPath.parentPath.isVariableDeclaration()) {
              const decl = path.parentPath.parentPath;
              if (decl.node.declarations.length === 1 && decl.node.start != null && decl.node.end != null) {
                output.remove(decl.node.start, decl.node.end);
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
          id: input.id,
          reason: 'dynamic-style-access',
          message: `Bare GSS style object '${path.node.name}' cannot be used as a runtime value in zero-runtime mode.`,
          suggestion: `Select a static style path such as ${path.node.name}.card.`,
          ...diagnosticRange(path.node)
        });
      }
    }
  });

  // Pass 3: Emit non-blocking GSS2107 warning on same-element cross-module JSX className composition.
  traverse(ast, {
    JSXAttribute(path) {
      const { name, value } = path.node;
      if (!t.isJSXIdentifier(name, { name: 'className' }) || !t.isJSXExpressionContainer(value)) {
        return;
      }
      if (
        t.isJSXOpeningElement(path.parent) &&
        t.isJSXIdentifier(path.parent.name) &&
        /^[a-z]/.test(path.parent.name.name) &&
        definiteClassModules(value.expression, path.scope, provenance, constScopeAliases).size > 1
      ) {
        diagnostics.push({
          code: 'GSS2107',
          severity: 'warning',
          phase: 'transform',
          id: input.id,
          message:
            'Same-element className composition from multiple GSS modules is unsupported; there is no cross-module precedence guarantee.',
          reason: 'cross-module-class-composition',
          suggestion: 'Use scopes from one GSS module on this element.',
          ...diagnosticRange(path.node)
        });
      }
    }
  });

  // Strip runtime default/namespace bindings (`import styles from './Card.gss'` -> `import './Card.gss'`)
  // so bundlers emit 0 bytes of JS runtime objects while retaining CSS dependency edges!
  const processedDecls = new Set<t.ImportDeclaration>();
  for (const mod of importedModules.values()) {
    if (!mod.canStripBinding || processedDecls.has(mod.importDecl)) continue;
    processedDecls.add(mod.importDecl);
    const decl = mod.importDecl;
    if (decl.start != null && decl.end != null) {
      output.overwrite(decl.start, decl.end, `import ${JSON.stringify(mod.specifierPath)};`);
    }
  }

  return {
    code: output.toString(),
    map: output.generateMap({ source: input.id, includeContent: true, hires: true }),
    diagnostics
  };
}

function findOutermostMemberChain(path: NodePath): NodePath | undefined {
  let current: NodePath = path;
  let foundMember: NodePath | undefined;
  while (current.parentPath) {
    const parent = current.parentPath;
    if (
      (parent.isMemberExpression() || parent.isOptionalMemberExpression()) &&
      parent.node.object === current.node
    ) {
      foundMember = parent;
      current = parent;
      continue;
    }
    if (
      parent.isTSAsExpression() ||
      parent.isTSTypeAssertion() ||
      parent.isTSNonNullExpression() ||
      parent.isParenthesizedExpression()
    ) {
      current = parent;
      continue;
    }
    break;
  }
  return foundMember;
}

function resolveScopePath(
  schema: ReactScopeSchema,
  names: readonly string[]
): ReactScopeNodeSchema | undefined {
  let nodes = schema.exports;
  let scope: ReactScopeNodeSchema | undefined;
  for (const name of names) {
    if (!Object.hasOwn(nodes, name)) return undefined;
    scope = nodes[name]!;
    nodes = scope.targets;
  }
  return scope;
}

function definiteClassModules(
  node: t.Node,
  scope: NodePath['scope'],
  provenance: WeakMap<t.Node, ProvenanceEntry>,
  constAliases: ReadonlyMap<Binding, ConstScopeAlias>
): ReadonlySet<string> {
  if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
    const entry = provenance.get(node);
    return new Set(entry?.known && entry.moduleId ? [entry.moduleId] : []);
  }
  if (t.isIdentifier(node)) {
    const binding = scope.getBinding(node.name);
    const alias = binding && constAliases.get(binding);
    if (
      alias &&
      alias.prefixPath.length > 0 &&
      resolveScopePath(alias.moduleInfo.schema, alias.prefixPath) &&
      alias.moduleInfo.schema.moduleId
    ) {
      return new Set([alias.moduleInfo.schema.moduleId]);
    }
    return new Set();
  }
  if (t.isBinaryExpression(node, { operator: '+' })) {
    return new Set([
      ...definiteClassModules(node.left, scope, provenance, constAliases),
      ...definiteClassModules(node.right, scope, provenance, constAliases)
    ]);
  }
  if (t.isTemplateLiteral(node)) {
    return new Set(
      node.expressions.flatMap((e) => [
        ...definiteClassModules(e, scope, provenance, constAliases)
      ])
    );
  }
  if (
    t.isCallExpression(node) &&
    t.isMemberExpression(node.callee) &&
    !node.callee.computed &&
    t.isIdentifier(node.callee.property, { name: 'join' }) &&
    t.isArrayExpression(node.callee.object) &&
    node.arguments.length === 1 &&
    t.isStringLiteral(node.arguments[0], { value: ' ' })
  ) {
    const elements = node.callee.object.elements;
    const isDefinite = elements.every(
      (e) =>
        e &&
        (t.isStringLiteral(e) ||
          definiteClassModules(e, scope, provenance, constAliases).size === 1)
    );
    if (isDefinite) {
      return new Set(
        elements.flatMap((e) => [
          ...definiteClassModules(e!, scope, provenance, constAliases)
        ])
      );
    }
  }
  return new Set();
}
