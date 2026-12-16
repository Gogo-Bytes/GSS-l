import { localEffectKeys } from './atomization-writes.js';
import { mixedCustomPropertyKeys, propertyNameKey } from './custom-property-names.js';
import { comparePropertyRenderOrder } from './module-order-policy.js';
import { getOwnershipPath, matchesOwnedTarget, selectorClassWeight } from './ownership-path.js';
import type { ParsedDeclaration, ParsedSelectorNode } from './parsed-stylesheet.js';

type DeclarationCandidate = ParsedDeclaration;

type RuleCandidate = {
  readonly extraClassWeight?: number;
  nodes: readonly Pick<ParsedSelectorNode, 'name'>[];
  declarations: readonly DeclarationCandidate[];
  sourceOrdinal: number;
};

export type ResolvedTarget<R extends RuleCandidate> = {
  path: readonly string[];
  occurrences: readonly { rule: R; declaration: DeclarationCandidate }[];
};

type RankedDeclaration<R extends RuleCandidate> = {
  rule: R;
  declaration: DeclarationCandidate;
  specificity: number;
  sourceOrdinal: number;
  declarationOrdinal: number;
};

export function resolveTargetDeclarations<R extends RuleCandidate>(
  rules: readonly R[],
  declaredTargetPaths: readonly (readonly string[])[] = rules.map(({ nodes }) =>
    getOwnershipPath(nodes)
  )
): readonly ResolvedTarget<R>[] {
  const targetPaths = new Map<string, readonly string[]>();
  for (const path of declaredTargetPaths) {
    targetPaths.set(serializePath(path), path);
  }

  return [...targetPaths.values()].map((targetPath) => {
    const occurrences = resolveOneTarget(rules, targetPath);
    return { path: targetPath, occurrences };
  });
}

function resolveOneTarget<R extends RuleCandidate>(
  rules: readonly R[],
  targetPath: readonly string[]
): readonly RankedDeclaration<R>[] {
  const winners = new Map<string, RankedDeclaration<R>>();

  const applicable = rules.filter((rule) =>
    matchesOwnedTarget(getOwnershipPath(rule.nodes), targetPath)
  );
  const mixed = mixedCustomPropertyKeys(applicable.flatMap((rule) => rule.declarations));
  const alternatives: RankedDeclaration<R>[] = [];
  for (const rule of applicable) {
    rule.declarations.forEach((declaration, declarationOrdinal) => {
      const candidate: RankedDeclaration<R> = {
        rule,
        declaration,
        specificity: selectorClassWeight(rule),
        sourceOrdinal: rule.sourceOrdinal,
        declarationOrdinal
      };
      if (mixed.has(propertyNameKey(declaration.property))) {
        alternatives.push(candidate);
        return;
      }
      for (const effect of localEffectKeys(declaration.property)) {
        const current = winners.get(effect);
        if (!current || comparePrecedence(candidate, current) > 0) {
          winners.set(effect, candidate);
        }
      }
    });
  }

  return [...new Set(winners.values()), ...alternatives].sort((left, right) =>
    comparePropertyRenderOrder(left.declaration.property, right.declaration.property)
  );
}

function comparePrecedence(
  left: RankedDeclaration<RuleCandidate>,
  right: RankedDeclaration<RuleCandidate>
): number {
  const important = Number(left.declaration.important) - Number(right.declaration.important);
  if (important !== 0) {
    return important;
  }

  const specificity = left.specificity - right.specificity;
  if (specificity !== 0) {
    return specificity;
  }

  const source = left.sourceOrdinal - right.sourceOrdinal;
  if (source !== 0) {
    return source;
  }

  return left.declarationOrdinal - right.declarationOrdinal;
}

function serializePath(path: readonly string[]): string {
  return JSON.stringify(path);
}
