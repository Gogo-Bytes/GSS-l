import { getOwnershipPath } from '../domain/ownership-path.js';
import type { StructuralInstance } from '../domain/plan-structural-relations.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import { bindClassMarker, ensureScopePath } from './scope-exports.js';
import { renderNodeQualifiers, renderWitnessSelector } from './selector-rendering.js';

export function emitRelationDeclarations(
  input: AtomicEmissionContext,
  instance: StructuralInstance
) {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  const { rule, witnesses, targetPath, relationRank } = instance;
  const qualifiers = witnesses.map(({ nodeIndex }) =>
    renderNodeQualifiers(rule.nodes[nodeIndex]!, moduleId, nameAllocator, roots)
  );
  const sources = witnesses
    .slice(0, -1)
    .map(({ path }) => bindClassMarker(roots, moduleId, nameAllocator, path));
  const render = (target: string) =>
    renderWitnessSelector(witnesses, (_, index) => ({
      ...qualifiers[index]!,
      marker: sources[index] ?? target
    }));
  // A static prefix selects declarations without requiring an extra DOM ancestor.
  const scoped = witnesses.length < rule.nodes.length;
  const scope = ensureScopePath(roots, targetPath);
  // Descendants are already planned per target. Explicit edges have one authored binding.
  const targets =
    scoped && rule.relations.some((edge) => edge !== 'descendant')
      ? (scope.inheritedAtoms ??= new Set())
      : scope.classNames;
  const binding = {
    layer: rule.layer,
    condition: ruleCondition(rule),
    state:
      'relation:' +
      JSON.stringify(
        witnesses.map(({ nodeIndex, incoming, classWeight }) => [
          rule.nodes[nodeIndex],
          incoming,
          classWeight
        ])
      ),
    ownership: { moduleId, path: getOwnershipPath(rule.nodes), specificity: rule.nodes.length }
  };
  for (const declaration of instance.declarations) {
    const write = declarationFor(declaration);
    if (!write) {
      continue;
    }
    const identity = { ...binding, ...moduleOrder.get(declaration, instance), ...write };
    const className = scoped
      ? nameAllocator.createAtomicName(identity)
      : bindClassMarker(roots, moduleId, nameAllocator, targetPath);
    if (scoped) {
      targets.add(className);
    }
    rules.push({
      kind: 'contextual-atom',
      identity,
      className,
      selector: selectorListBranch(rule, render(className)),
      wrappers: rule.conditions,
      layer: rule.layer,
      relationRank,
      source: declaration.source
    });
  }
}
