import { equivalentWriteWinners } from './equivalent-write-winners.js';
import type { OrderInstance } from './order-occurrences.js';
import type {
  ParsedCondition,
  ParsedHasGroup,
  ParsedStyleRule,
  SelectorRelation
} from './parsed-stylesheet.js';
import type { DescendantInstance } from './plan-descendant-conditions.js';
import { boundPredicates, type StructuralBinding } from './selector-bindings.js';

type Constraint = {
  targetPath: readonly string[];
  sourcePath?: readonly string[];
  predicates: readonly string[];
  runtime?: { edges: readonly SelectorRelation[]; paths: readonly (readonly string[])[] };
  observation?: readonly ParsedHasGroup[];
};

export type StructuralInstance = DescendantInstance<ParsedStyleRule>;
export type RuntimeStructuralInstance = StructuralInstance & { sourcePath: readonly string[] };

type ComparisonInstance = OrderInstance;
type Candidate<I extends ComparisonInstance = ComparisonInstance> = {
  instance: I;
  constraint: Constraint;
};

export function sameStringArray(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function samePathMatrix(
  a: readonly (readonly string[])[],
  b: readonly (readonly string[])[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (!sameStringArray(a[i], b[i])) {
      return false;
    }
  }
  return true;
}

export function sameConditions(
  a: readonly ParsedCondition[],
  b: readonly ParsedCondition[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.kind !== b[i]!.kind || a[i]!.query !== b[i]!.query) {
      return false;
    }
  }
  return true;
}

function implies(a: Constraint, b: Constraint): boolean {
  if (!sameStringArray(a.targetPath, b.targetPath)) {
    return false;
  }
  if (b.observation && a.observation !== b.observation) {
    return false;
  }
  if (b.runtime) {
    if (!a.runtime || a.runtime.edges.length < b.runtime.edges.length) {
      return false;
    }
    const suffixPaths = a.runtime.paths.slice(-b.runtime.paths.length);
    if (!samePathMatrix(suffixPaths, b.runtime.paths)) {
      return false;
    }
    const aligned = a.runtime.edges.slice(a.runtime.edges.length - b.runtime.edges.length);
    const edgesImplied = aligned.every(
      (edge, index) =>
        edge === b.runtime!.edges[index] ||
        (edge === 'adjacent' && b.runtime!.edges[index] === 'general-sibling')
    );
    if (!edgesImplied) {
      return false;
    }
  }
  if (b.predicates.length === 0) {
    return true;
  }
  if (
    !sameStringArray(a.sourcePath, b.sourcePath) ||
    !b.predicates.every((part) => a.predicates.includes(part))
  ) {
    return false;
  }
  return (
    Boolean(b.runtime) ||
    !a.runtime ||
    a.runtime.edges.every((edge) => edge === 'child' || edge === 'descendant')
  );
}

function constraintForInstance(instance: ComparisonInstance): Constraint {
  const witnesses = instance.witnesses ?? [];
  const edges = witnesses.flatMap((w) => (w.incoming === null ? [] : [w.incoming]));
  const hasRuntime = edges.length > 1 || edges.some((edge) => edge !== 'descendant');
  return {
    targetPath: instance.targetPath,
    ...(instance.sourcePath ? { sourcePath: instance.sourcePath } : {}),
    predicates: boundPredicates({ rule: instance.rule, witnesses }),
    ...(hasRuntime ? { runtime: { edges, paths: witnesses.map((w) => w.path) } } : {})
  };
}

export function strictlyRefines(a: ComparisonInstance, b: ComparisonInstance): boolean {
  if (!a.witnesses || !b.witnesses || !sameContext(a, b)) {
    return false;
  }
  const left = constraintForInstance(a);
  const right = constraintForInstance(b);
  return implies(left, right) && !implies(right, left);
}

function sameContext(a: ComparisonInstance, b: ComparisonInstance): boolean {
  return (
    sameStringArray(a.targetPath, b.targetPath) &&
    a.rule.layer === b.rule.layer &&
    sameConditions(a.rule.conditions, b.rule.conditions) &&
    (a.rule.nodes.at(-1)?.pseudoElement ?? null) === (b.rule.nodes.at(-1)?.pseudoElement ?? null)
  );
}

function resolveEquivalentGroups(candidates: readonly Candidate[]) {
  const emission = new Map<ComparisonInstance, ComparisonInstance['declarations']>();
  const functionSignature = new Map(
    candidates.map((c) => [
      c,
      c.instance.rule.nodes
        .flatMap((n) => n.states.filter((s) => s.includes('(')))
        .sort()
        .join('\0')
    ])
  );
  const pending = new Set(candidates);
  for (const first of candidates) {
    if (!pending.has(first)) {
      continue;
    }
    const group = [...pending].filter(
      (candidate) =>
        functionSignature.get(first) === functionSignature.get(candidate) &&
        sameContext(first.instance, candidate.instance) &&
        implies(first.constraint, candidate.constraint) &&
        implies(candidate.constraint, first.constraint)
    );
    for (const candidate of group) {
      pending.delete(candidate);
    }
    for (const [instance, selected] of equivalentWriteWinners(group.map((c) => c.instance))) {
      const declarations = instance.declarations;
      emission.set(
        instance,
        selected.emitted.map((i) => declarations[i]!)
      );
      instance.declarations = selected.admitted.map((i) => declarations[i]!);
    }
  }
  return emission;
}

export function planStructuralRelations(
  bindings: readonly StructuralBinding[],
  descendants: readonly StructuralInstance[],
  orderedRules?: ReadonlySet<ParsedStyleRule>
): { instances: RuntimeStructuralInstance[]; descendants: StructuralInstance[] } {
  if (bindings.length === 0) {
    return { instances: [], descendants: [...descendants] };
  }
  const structural: Candidate<RuntimeStructuralInstance>[] = bindings.map((binding) => {
    const instance: RuntimeStructuralInstance = {
      ...binding,
      relationRank: 0,
      declarations: binding.rule.declarations
    };
    return {
      instance,
      constraint: constraintForInstance(instance)
    };
  });
  const inherited: Candidate<StructuralInstance>[] = descendants.map((instance) => ({
    instance: { ...instance },
    constraint: constraintForInstance(instance)
  }));
  const emission = resolveEquivalentGroups(
    structural.filter((c) => !orderedRules?.has(c.instance.rule))
  );
  const candidates = [...inherited, ...structural];

  const ranks = new Map<Candidate, number>(
    inherited.map((candidate) => [candidate, candidate.instance.relationRank])
  );
  function rank(candidate: Candidate): number {
    const previous = ranks.get(candidate);
    if (previous !== undefined) {
      return previous;
    }
    const broader = candidates.filter(
      (other) =>
        sameContext(candidate.instance, other.instance) &&
        implies(candidate.constraint, other.constraint) &&
        !implies(other.constraint, candidate.constraint)
    );
    const value = broader.reduce((maximum, other) => Math.max(maximum, rank(other) + 1), 0);
    ranks.set(candidate, value);
    return value;
  }

  for (const candidate of structural) {
    candidate.instance.relationRank = rank(candidate);
    candidate.instance.declarations =
      emission.get(candidate.instance) ?? candidate.instance.declarations;
  }
  return {
    instances: structural.map(({ instance }) => instance),
    descendants: inherited.map(({ instance }) => instance)
  };
}
