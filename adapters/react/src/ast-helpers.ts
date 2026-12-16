import { parse } from '@babel/parser';
import traverseModule, { type NodePath, type TraverseOptions } from '@babel/traverse';
import * as t from '@babel/types';
import type { ReactGssDiagnostic, ReactScopeNodeSchema, ReactScopeSchema } from './index.js';

export const traverse = (typeof traverseModule === 'function'
  ? traverseModule
  : traverseModule.default) as unknown as (node: t.Node, options?: TraverseOptions) => void;

export type ImportedStyleModule = {
  importDecl: t.ImportDeclaration;
  specifierPath: string;
  schema: ReactScopeSchema;
  canStripBinding: boolean;
};

export type ConstScopeAlias = {
  moduleInfo: ImportedStyleModule;
  prefixPath: readonly string[];
};

export type ProvenanceEntry = {
  moduleId?: string;
  known: boolean;
};

export function parseReactSource(id: string, source: string) {
  return parse(source, {
    sourceType: 'module',
    sourceFilename: id,
    plugins: /\.[cm]?ts$/.test(id) ? ['typescript'] : ['typescript', 'jsx']
  });
}

export function isRuntimeGssImport(node: t.Node): node is t.ImportDeclaration {
  return (
    t.isImportDeclaration(node) && node.importKind !== 'type' && node.source.value.endsWith('.gss')
  );
}

export function readNodeRange(node: t.Node): { start: number; end: number } | undefined {
  if (
    node.start === null ||
    node.start === undefined ||
    node.end === null ||
    node.end === undefined
  ) {
    return undefined;
  }
  return { start: node.start, end: node.end };
}

export function diagnosticRange(node: t.Node): Pick<ReactGssDiagnostic, 'range'> {
  const range = readNodeRange(node);
  return range ? { range } : {};
}

export function unwrapTsExpression(expr: t.Expression | t.Super): t.Expression | t.Super {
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

export function readStaticPropertyName(member: t.MemberExpression | t.OptionalMemberExpression): {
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

export function extractMemberChain(expr: t.Node): {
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

export function isParentMemberObject(path: NodePath): boolean {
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

export function isInsideTypePosition(path: NodePath): boolean {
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

export function findOutermostMemberChain(path: NodePath): NodePath | undefined {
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

export function resolveScopePath(
  schema: ReactScopeSchema,
  names: readonly string[]
): ReactScopeNodeSchema | undefined {
  let nodes = schema.exports;
  let scope: ReactScopeNodeSchema | undefined;
  for (const name of names) {
    if (!Object.hasOwn(nodes, name)) {
      return undefined;
    }
    scope = nodes[name]!;
    nodes = scope.targets;
  }
  return scope;
}
