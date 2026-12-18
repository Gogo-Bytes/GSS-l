import {
  getOwnershipPath,
  isSubsequence,
  matchesOwnedTarget,
  selectorClassWeight
} from './ownership-path.js';
import type { ParsedCondition, ParsedStyleRule, SelectorRelation } from './parsed-stylesheet.js';
import { hasNodeDomTests } from './rule-classification.js';

export type DescendantRule = Pick<
  ParsedStyleRule,
  'nodes' | 'selectorListGuard' | 'extraClassWeight'
> & {
  conditions: readonly Pick<ParsedCondition, 'kind' | 'query'>[];
  layer: string | null;
  sourceOrdinal: number;
  declarations: readonly { property: string; value: string; important: boolean }[];
};

export type DomWitness = {
  readonly nodeIndex: number;
  readonly path: readonly string[];
  readonly incoming: SelectorRelation | null;
  readonly classWeight: number;
};

export type ConditionBinding<R extends DescendantRule> = {
  readonly rule: Readonly<R>;
  readonly witnesses: readonly DomWitness[];
  readonly targetPath: readonly string[];
  readonly sourcePath?: readonly string[];
  readonly sourceIndex: number;
  readonly specificity: number;
};

type WitnessBinding = Pick<ConditionBinding<DescendantRule>, 'witnesses' | 'rule'>;

export function boundPredicates({ witnesses, rule }: WitnessBinding): string[] {
  return witnesses.flatMap((w) => {
    const node = rule.nodes[w.nodeIndex]!;
    // An input can match :disabled through a fieldset without having [disabled].
    return [
      ...(node.tagPrefix ? [JSON.stringify([w.path, 'tag', node.tagPrefix])] : []),
      ...(node.externalQualifiers ?? []).map((q) => JSON.stringify([w.path, 'external', q])),
      ...node.states.map((state) => JSON.stringify([w.path, 'state', state])),
      ...node.attributes.map((attr) => JSON.stringify([w.path, 'attribute', attr]))
    ];
  });
}

const asciiFold = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

export function exclusiveWitnesses(a: WitnessBinding, b: WitnessBinding): boolean {
  for (
    let i = a.witnesses.length - 1, j = b.witnesses.length - 1;
    i >= 0 && j >= 0;
    i -= 1, j -= 1
  ) {
    const aw = a.witnesses[i]!;
    const bw = b.witnesses[j]!;
    const left = a.rule.nodes[aw.nodeIndex]!;
    const right = b.rule.nodes[bw.nodeIndex]!;
    if (
      left.states.some((s) => right.states.includes(`not(:${s})`)) ||
      right.states.some((s) => left.states.includes(`not(:${s})`))
    ) {
      return true;
    }
    if (
      left.attributes.some(
        (x) =>
          x.operator === '=' &&
          right.attributes.some(
            (y) =>
              y.operator === '=' &&
              x.attribute === y.attribute &&
              x.value !== y.value &&
              (x.attribute.startsWith('data-') || asciiFold(x.value) !== asciiFold(y.value))
          )
      )
    ) {
      return true;
    }
    if (aw.incoming !== bw.incoming || (aw.incoming !== 'child' && aw.incoming !== 'adjacent')) {
      break;
    }
  }
  return false;
}

export type BoundDescendantTarget<R extends DescendantRule> = {
  readonly targetPath: readonly string[];
  readonly bindings: readonly ConditionBinding<R>[];
};

export function bindDescendantConditions<R extends DescendantRule>(
  rules: readonly R[],
  declaredPaths: readonly (readonly string[])[]
): readonly BoundDescendantTarget<R>[] {
  const uniquePaths = new Map<string, readonly string[]>();
  for (const path of declaredPaths) {
    uniquePaths.set(path.join('\0'), path);
  }

  return [...uniquePaths.values()].map((targetPath) => ({
    targetPath,
    bindings: rules.flatMap((rule) => {
      const sourceIndex = rule.nodes.findIndex(hasNodeDomTests);
      const ancestors = rule.nodes.slice(0, -1).flatMap((n, i) => (hasNodeDomTests(n) ? [i] : []));
      const weight = selectorClassWeight(rule);
      return descendantWitnesses(getOwnershipPath(rule.nodes), targetPath, ancestors, weight).map(
        (witnesses) => {
          const sourcePath = sourceIndex < 0 ? undefined : witnesses[0]!.path;
          const specificity = witnesses.reduce(
            (sum, w) => sum + nodeStrength(rule, w.nodeIndex),
            weight
          );
          return {
            rule,
            targetPath,
            sourceIndex,
            witnesses,
            ...(sourcePath ? { sourcePath } : {}),
            specificity
          };
        }
      );
    })
  }));
}

export type StructuralBinding = ConditionBinding<ParsedStyleRule> & {
  readonly sourcePath: readonly string[];
};

export function bindStructuralRelations(
  rules: readonly ParsedStyleRule[]
): readonly StructuralBinding[] {
  return rules.map((rule) => {
    const targetPath = getOwnershipPath(rule.nodes);
    const firstEdge = rule.relations.findIndex((relation) => relation !== 'descendant');
    if (firstEdge < 0) {
      throw new Error('Structural binding requires a runtime relation.');
    }
    const indices = rule.nodes.flatMap((node, i) =>
      i >= firstEdge || hasNodeDomTests(node) ? [i] : []
    );
    const sourceIndex = indices[0]!;
    const witnesses = indices.map((nodeIndex, i) => ({
      nodeIndex,
      path: targetPath.slice(0, nodeIndex + 1),
      incoming: i === 0 ? null : rule.relations[nodeIndex - 1]!,
      classWeight:
        nodeIndex -
        (indices[i - 1] ?? -1) +
        (i === indices.length - 1 ? (rule.extraClassWeight ?? 0) : 0)
    }));
    const specificity = witnesses.reduce(
      (sum, w) => sum + nodeStrength(rule, w.nodeIndex),
      selectorClassWeight(rule)
    );
    return {
      rule,
      targetPath,
      sourceIndex,
      witnesses,
      sourcePath: witnesses[0]!.path,
      specificity
    };
  });
}

function nodeStrength(rule: DescendantRule, index: number): number {
  const node = rule.nodes[index]!;
  const stateWeight = node.states.filter((state) => !state.startsWith('where(')).length;
  const externalWeight = (node.externalQualifiers ?? []).length;
  const idWeight = node.tagPrefix?.includes('#') ? 100 : 0;
  return stateWeight + node.attributes.length + externalWeight + idWeight;
}

function descendantWitnesses(
  path: readonly string[],
  target: readonly string[],
  ancestors: readonly number[],
  weight: number
): DomWitness[][] {
  if (!matchesOwnedTarget(path, target)) {
    return [];
  }
  const result: DomWitness[][] = [];
  const prefix: DomWitness[] = [];

  function visit(depth: number, authoredStart: number, targetStart: number) {
    const index = ancestors[depth];
    if (index === undefined) {
      result.push([
        ...prefix,
        {
          nodeIndex: path.length - 1,
          path: target,
          incoming: depth > 0 ? 'descendant' : null,
          classWeight: weight - depth
        }
      ]);
      return;
    }
    for (let pos = targetStart; pos < target.length - 1; pos += 1) {
      if (
        target[pos] !== path[index] ||
        !isSubsequence(path.slice(authoredStart, index), target.slice(targetStart, pos)) ||
        !matchesOwnedTarget(path.slice(index + 1), target.slice(pos + 1))
      ) {
        continue;
      }
      prefix.push({
        nodeIndex: index,
        path: target.slice(0, pos + 1),
        incoming: depth > 0 ? 'descendant' : null,
        classWeight: 1
      });
      visit(depth + 1, index + 1, pos + 1);
      prefix.pop();
    }
  }

  visit(0, 0, 0);
  return result;
}
