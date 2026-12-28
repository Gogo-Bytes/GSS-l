import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import {
  diagnosticRange,
  isExpressionWrapper,
  resolveScopePath,
  traverse,
  type ConstScopeAlias,
  type ProvenanceEntry
} from './ast-helpers.js';
import type { ReactGssDiagnostic } from './index.js';

/** Emit non-blocking GSS2107 warnings when a host JSX element composes classes from multiple GSS modules. */
export function checkCrossModuleClassComposition(
  ast: t.File,
  id: string,
  provenance: WeakMap<t.Node, ProvenanceEntry>,
  constScopeAliases: ReadonlyMap<Binding, ConstScopeAlias>,
  diagnostics: ReactGssDiagnostic[]
): void {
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
          id,
          message:
            'Same-element className composition from multiple GSS modules is unsupported; there is no cross-module precedence guarantee.',
          reason: 'cross-module-class-composition',
          suggestion: 'Use scopes from one GSS module on this element.',
          ...diagnosticRange(path.node)
        });
      }
    }
  });
}

function definiteClassModules(
  node: t.Node,
  scope: NodePath['scope'],
  provenance: WeakMap<t.Node, ProvenanceEntry>,
  constAliases: ReadonlyMap<Binding, ConstScopeAlias>
): ReadonlySet<string> {
  if (isExpressionWrapper(node)) {
    return definiteClassModules(node.expression, scope, provenance, constAliases);
  }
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
      node.expressions.flatMap((e) => [...definiteClassModules(e, scope, provenance, constAliases)])
    );
  }
  if (isSpaceJoinArrayCall(node)) {
    const elements = node.callee.object.elements;
    const isDefinite = elements.every(
      (e) =>
        e &&
        (t.isStringLiteral(e) ||
          definiteClassModules(e, scope, provenance, constAliases).size === 1)
    );
    if (isDefinite) {
      return new Set(
        elements.flatMap((e) => [...definiteClassModules(e!, scope, provenance, constAliases)])
      );
    }
  }
  return new Set();
}

function isSpaceJoinArrayCall(
  node: t.Node
): node is t.CallExpression & { callee: t.MemberExpression & { object: t.ArrayExpression } } {
  return (
    t.isCallExpression(node) &&
    t.isMemberExpression(node.callee) &&
    !node.callee.computed &&
    t.isIdentifier(node.callee.property, { name: 'join' }) &&
    t.isArrayExpression(node.callee.object) &&
    node.arguments.length === 1 &&
    t.isStringLiteral(node.arguments[0], { value: ' ' })
  );
}
