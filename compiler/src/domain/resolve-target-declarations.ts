import { equivalentWriteWinners } from './equivalent-write-winners.js';
import { comparePropertyRenderOrder } from './module-order-policy.js';
import { getOwnershipPath, matchesOwnedTarget, selectorClassWeight } from './ownership-path.js';
import type { ParsedDeclaration, ParsedSelectorNode } from './parsed-stylesheet.js';

type RuleCandidate = {
  readonly extraClassWeight?: number;
  nodes: readonly Pick<ParsedSelectorNode, 'name'>[];
  declarations: readonly ParsedDeclaration[];
  sourceOrdinal: number;
};

export type ResolvedTarget<R extends RuleCandidate> = {
  path: readonly string[];
  occurrences: readonly { rule: R; declaration: ParsedDeclaration }[];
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

  return [...targetPaths.values()].map((path) => {
    const applicable = rules
      .filter((rule) => matchesOwnedTarget(getOwnershipPath(rule.nodes), path))
      .map((rule) => ({
        rule,
        specificity: selectorClassWeight(rule),
        declarations: rule.declarations
      }));
    const occurrences = [...equivalentWriteWinners(applicable)]
      .flatMap(([{ rule }, indices]) =>
        indices.map((index) => ({ rule, declaration: rule.declarations[index]! }))
      )
      .sort((a, b) => comparePropertyRenderOrder(a.declaration.property, b.declaration.property));
    return { path, occurrences };
  });
}

function serializePath(path: readonly string[]): string {
  return JSON.stringify(path);
}
