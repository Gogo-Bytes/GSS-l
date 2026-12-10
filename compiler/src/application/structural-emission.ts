import type { RuntimeStructuralInstance } from '../domain/plan-structural-relations.js';
import type { ContextualRelationIdentity } from '../domain/readable-name.js';
import { hasNodeDomTests } from '../domain/rule-classification.js';
import { boundPredicates } from '../domain/selector-bindings.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import type { ContextualDeclarationIdentity } from './planned-declaration.js';
import { ensureScopePath } from './scope-exports.js';
import {
  canonicalAttributeCondition,
  renderNodeQualifiers,
  renderWitnessSelector
} from './selector-rendering.js';

export function emitStructuralRules(
  input: AtomicEmissionContext & {
    instances: readonly RuntimeStructuralInstance[];
  }
): void {
  const {
    rules,
    instances,
    moduleId,
    declarationFor,
    nameAllocator,
    roots,
    moduleOrder
  } = input;

  for (const instance of instances) {
    const { rule, declarations, relationRank, targetPath, witnesses } = instance;
    const wrappers = rule.conditions;
    const condition = ruleCondition(rule);
    const layer = rule.layer;
    const first = witnesses[0]!;
    const sourcePath = first.path;
    const runtimeRelations = witnesses.slice(1).map((witness) => witness.incoming!);
    const firstNode = rule.nodes[first.nodeIndex]!;
    const sourceState = firstNode.states.join(':') || undefined;
    const sourceAttributeCondition = firstNode.attributes[0];
    const sourceAttribute = sourceAttributeCondition
      ? canonicalAttributeCondition(sourceAttributeCondition)
      : undefined;

    const renderedWitnesses = witnesses.map(({ nodeIndex }) =>
      renderNodeQualifiers(rule.nodes[nodeIndex]!, moduleId, nameAllocator, roots)
    );
    const lastRendered = renderedWitnesses.at(-1)!;
    const targetSuffix = `${lastRendered.prefix}${lastRendered.suffix}`;

    const hasConditionedPrefix = runtimeRelations[0] === 'descendant';
    const hasExtraQualifiers = witnesses.some(({ nodeIndex }) => {
      const n = rule.nodes[nodeIndex]!;
      return Boolean(n.tagPrefix || n.externalQualifiers?.length || n.pseudoElement);
    });
    const hasIntermediateTests = witnesses
      .slice(1, -1)
      .some((w) => hasNodeDomTests(rule.nodes[w.nodeIndex]!));
    const needsWitnessKey =
      hasConditionedPrefix ||
      hasExtraQualifiers ||
      firstNode.attributes.length > 1 ||
      hasIntermediateTests ||
      (witnesses.length > 2 && Boolean(targetSuffix));

    const tests = needsWitnessKey
      ? {
          witnessKey: [
            ...boundPredicates(instance),
            ...(rule.nodes.at(-1)?.pseudoElement ? [`::${rule.nodes.at(-1)!.pseudoElement}`] : [])
          ].join('|')
        }
      : {
          ...(sourceState ? { sourceState } : {}),
          ...(sourceAttribute ? { sourceAttribute } : {}),
          ...(targetSuffix ? { targetSuffix } : {})
        };

    const relationIdentity: ContextualRelationIdentity = {
      moduleId,
      layer,
      condition,
      relations: runtimeRelations,
      ...tests,
      sourcePath,
      targetPath
    };

    const targetMarker = nameAllocator.createTargetMarker(relationIdentity);
    const markers = witnesses.map(({ path }, index) => {
      let marker: string;
      if (index === 0 && !hasNodeDomTests(firstNode)) {
        marker = nameAllocator.createSourceMarker(moduleId, sourcePath, condition, layer);
      } else if (index === witnesses.length - 1) {
        marker = targetMarker;
      } else {
        marker = nameAllocator.createContextMarker(relationIdentity, index, path);
      }
      ensureScopePath(roots, path).classNames.add(marker);
      return marker;
    });

    const selector = renderWitnessSelector(witnesses, (_, i) => ({
      prefix: renderedWitnesses[i]!.prefix,
      marker: markers[i]!,
      suffix: renderedWitnesses[i]!.suffix
    }));

    for (const declaration of declarations) {
      const write = declarationFor(declaration);
      if (!write) continue;
      const identity: ContextualDeclarationIdentity = {
        ...relationIdentity,
        ...(moduleOrder.get(declaration, instance) ?? {}),
        ...write
      };
      rules.push({
        kind: 'contextual-atom',
        identity,
        className: targetMarker,
        selector: selectorListBranch(rule, selector),
        wrappers,
        layer,
        relationRank,
        source: declaration.source
      });
    }
  }
}
