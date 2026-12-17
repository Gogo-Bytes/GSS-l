import { getOwnershipPath, selectorClassWeight } from '../domain/ownership-path.js';
import type { ParsedStyleRule } from '../domain/parsed-stylesheet.js';
import type { DescendantInstance } from '../domain/plan-descendant-conditions.js';
import { sameStringArray } from '../domain/plan-structural-relations.js';
import type {
  ContextualRelationIdentity,
  PureDeclarationIdentity
} from '../domain/readable-name.js';
import { boundPredicates } from '../domain/selector-bindings.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import type { PlannedOwnershipGroup } from './ownership-planning.js';
import { ensureScopePath } from './scope-exports.js';
import {
  canonicalAttributeCondition,
  renderNodeQualifiers,
  renderWitnessSelector
} from './selector-rendering.js';

export function emitOwnershipRules(
  input: AtomicEmissionContext & {
    localRules: readonly ParsedStyleRule[];
    descendants?: readonly DescendantInstance<ParsedStyleRule>[];
    ownershipGroups: readonly PlannedOwnershipGroup[];
  }
): void {
  const { localRules, descendants, ownershipGroups } = input;
  if (descendants) {
    emitDescendantRules(input, localRules, descendants);
  }
  emitPureOwnershipGroups(input, ownershipGroups);
}

function emitDescendantRules(
  input: AtomicEmissionContext,
  localRules: readonly ParsedStyleRule[],
  descendants: readonly DescendantInstance<ParsedStyleRule>[]
): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  for (const rule of localRules) {
    ensureScopePath(roots, getOwnershipPath(rule.nodes));
  }
  for (const instance of descendants) {
    const { rule, targetPath, sourceIndex, witnesses, relationRank } = instance;
    const first = witnesses[0]!;
    const wrappers = rule.conditions;
    const condition = ruleCondition(rule);
    const layer = rule.layer;
    const firstNode = rule.nodes[first.nodeIndex]!;
    const { states, attributes } = firstNode;
    const attribute = attributes[0];
    const localMarkers = new Set<string>();
    const firstRendered = renderNodeQualifiers(
      firstNode,
      moduleId,
      nameAllocator,
      roots,
      localMarkers
    );
    const scope = ensureScopePath(roots, targetPath);

    if (witnesses.length > 1) {
      const sourcePath = first.path;
      const authoredPath = getOwnershipPath(rule.nodes);
      const renderedWitnesses = witnesses.map(({ nodeIndex }, i) =>
        i === 0
          ? firstRendered
          : renderNodeQualifiers(rule.nodes[nodeIndex]!, moduleId, nameAllocator, roots)
      );
      const hasExtraQualifiers = Boolean(
        firstNode.tagPrefix || firstNode.externalQualifiers?.length
      );
      const complexTests =
        witnesses.length > 2 ||
        Boolean(renderedWitnesses.at(-1)?.suffix) ||
        Boolean(renderedWitnesses.at(-1)?.prefix) ||
        attributes.length > 1 ||
        Boolean(attribute && states.length > 0) ||
        hasExtraQualifiers;

      const testField = complexTests
        ? { witnessKey: boundPredicates(instance).join('|') }
        : attribute
          ? { sourceAttribute: canonicalAttributeCondition(attribute) }
          : { sourceState: states.join(':') };

      const relationIdentity: ContextualRelationIdentity = {
        moduleId,
        layer,
        condition,
        sourcePath,
        targetPath,
        relations: rule.relations.slice(sourceIndex),
        ...testField,
        ...(!sameStringArray(authoredPath, targetPath) ? { authoredPath } : {})
      };
      const targetMarker = nameAllocator.createTargetMarker(relationIdentity);
      const selector = renderWitnessSelector(witnesses, ({ path }, i) => {
        const marker =
          i === witnesses.length - 1
            ? targetMarker
            : nameAllocator.createContextMarker(relationIdentity, i, path);
        ensureScopePath(roots, path).classNames.add(marker);
        return {
          prefix: renderedWitnesses[i]!.prefix,
          marker,
          suffix: renderedWitnesses[i]!.suffix
        };
      });
      appendContextualInstanceRules({
        rules,
        instance,
        rule,
        targetMarker,
        selector,
        wrappers,
        layer,
        relationRank,
        relationIdentity,
        declarationFor,
        moduleOrder
      });
      continue;
    }

    const stateMarkers = [...localMarkers];
    const subjectMarker =
      stateMarkers.length > 0 && states.some((state) => state.startsWith('is('))
        ? nameAllocator.createScopeMarker(moduleId, targetPath)
        : undefined;
    const hasTagOrExternal = Boolean(firstNode.tagPrefix || firstNode.externalQualifiers?.length);
    let stateKey = 'self';
    if (hasTagOrExternal || (attribute && (attributes.length > 1 || states.length > 0))) {
      stateKey = `compound:${firstRendered.prefix}|${firstRendered.suffix}`;
    } else if (attribute) {
      stateKey = canonicalAttributeCondition(attribute);
    } else if (states.length > 0) {
      stateKey = states.join(':');
    }

    for (const declaration of instance.declarations) {
      const write = declarationFor(declaration);
      if (!write) {
        continue;
      }
      const identity: PureDeclarationIdentity = {
        layer,
        condition,
        state: stateKey,
        ...(first.classWeight > 1 ? { classWeight: first.classWeight } : {}),
        ...moduleOrder.get(declaration, instance),
        ...(stateMarkers.length > 0 ? { stateMarkers } : {}),
        ...write,
        ...(subjectMarker
          ? { ownership: { moduleId, path: targetPath, specificity: rule.nodes.length } }
          : {})
      };
      const className = subjectMarker ?? nameAllocator.createAtomicName(identity);
      scope.classNames.add(className);
      const renderedSelector = renderWitnessSelector(witnesses, () => ({
        prefix: firstRendered.prefix,
        marker: className,
        suffix: firstRendered.suffix
      }));
      rules.push({
        kind: sourceIndex < 0 ? 'pure-atom' : 'contextual-atom',
        identity,
        className,
        selector: selectorListBranch(rule, renderedSelector),
        wrappers,
        layer,
        relationRank,
        source: declaration.source
      });
    }
  }
}

function emitPureOwnershipGroups(
  input: AtomicEmissionContext,
  ownershipGroups: readonly PlannedOwnershipGroup[]
): void {
  const { rules, declarationFor, nameAllocator, roots, moduleOrder } = input;
  for (const { wrappers, condition, layer, targets } of ownershipGroups) {
    for (const target of targets) {
      const scope = ensureScopePath(roots, target.path);
      for (const { rule, declaration } of target.occurrences) {
        const write = declarationFor(declaration);
        if (!write) {
          continue;
        }
        const classWeight = selectorClassWeight(rule);
        const identity: PureDeclarationIdentity = {
          layer,
          condition,
          state: 'self',
          ...(classWeight > 1 ? { classWeight } : {}),
          ...moduleOrder.get(declaration, { rule, targetPath: target.path }),
          ...write
        };
        const className = nameAllocator.createAtomicName(identity);
        scope.classNames.add(className);
        rules.push({
          kind: 'pure-atom',
          identity,
          className,
          selector: selectorListBranch(rule, `.${className}`.repeat(classWeight)),
          wrappers,
          layer,
          source: declaration.source
        });
      }
    }
  }
}

function appendContextualInstanceRules(input: {
  rules: AtomicEmissionContext['rules'];
  instance: DescendantInstance<ParsedStyleRule>;
  rule: ParsedStyleRule;
  targetMarker: string;
  selector: string;
  wrappers: ParsedStyleRule['conditions'];
  layer: string | null;
  relationRank: number;
  relationIdentity: ContextualRelationIdentity;
  declarationFor: AtomicEmissionContext['declarationFor'];
  moduleOrder: AtomicEmissionContext['moduleOrder'];
}): void {
  const {
    rules,
    instance,
    rule,
    targetMarker,
    selector,
    wrappers,
    layer,
    relationRank,
    relationIdentity,
    declarationFor,
    moduleOrder
  } = input;
  for (const declaration of instance.declarations) {
    const write = declarationFor(declaration);
    if (!write) {
      continue;
    }
    rules.push({
      kind: 'contextual-atom',
      className: targetMarker,
      selector: selectorListBranch(rule, selector),
      wrappers,
      layer,
      relationRank,
      source: declaration.source,
      identity: {
        ...relationIdentity,
        ...moduleOrder.get(declaration, instance),
        ...write
      }
    });
  }
}
