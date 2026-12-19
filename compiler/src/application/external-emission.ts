import type { OwnedTargetBinding } from '../domain/order-occurrences.js';
import { createReadableAtomicName, type PureDeclarationIdentity } from '../domain/readable-name.js';
import { isPureOwnershipRule } from '../domain/rule-classification.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import { bindClassMarker } from './scope-exports.js';
import {
  renderAnchorPrefix,
  renderNodeQualifiers,
  renderRelationCombinator
} from './selector-rendering.js';

export function emitExternalRules(
  input: AtomicEmissionContext & {
    sameNodeAnchors: readonly OwnedTargetBinding[];
    externalAnchors: readonly OwnedTargetBinding[];
  }
): void {
  emitAnchorGroup(input, input.sameNodeAnchors, 'same-node');
  emitAnchorGroup(input, input.externalAnchors, 'external');
}

function emitAnchorGroup(
  input: AtomicEmissionContext,
  anchors: readonly OwnedTargetBinding[],
  mode: 'same-node' | 'external'
): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  for (const { rule, targetPath } of anchors) {
    const className = bindClassMarker(roots, moduleId, nameAllocator, targetPath);
    const ancestorPrefix = renderAnchorPrefix(input, rule, targetPath);
    const classWeight = 1 + (rule.extraClassWeight ?? 0);
    const lastNode = rule.nodes.at(-1)!;
    const { prefix: lastPrefix, suffix: lastSuffix } = renderNodeQualifiers(
      lastNode,
      moduleId,
      nameAllocator,
      roots
    );
    const isPureFlat = rule.nodes.length === 1 && isPureOwnershipRule(rule);
    const externalSuffix =
      mode === 'external'
        ? (() => {
            const edge = renderRelationCombinator(rule.externalTarget!.relation);
            return edge
              ? `${edge} ${rule.externalTarget!.selector}`
              : rule.externalTarget!.selector;
          })()
        : undefined;

    for (const declaration of rule.declarations) {
      const write = declarationFor(declaration);
      if (!write) {
        continue;
      }
      const orderInfo = moduleOrder.get(declaration, { rule, targetPath });
      const suffix = mode === 'same-node' ? rule.externalCondition : externalSuffix;
      const stateDescriptor =
        isPureFlat && mode === 'external'
          ? `external:${suffix}`
          : `external-${mode}:${JSON.stringify([rule.nodes, rule.relations, suffix])}`;

      const identity: PureDeclarationIdentity = {
        layer: rule.layer,
        condition: ruleCondition(rule),
        state: stateDescriptor,
        ...(classWeight > 1 ? { classWeight } : {}),
        ...orderInfo,
        // Flat external targets share declarations across files while retaining local anchors.
        ...(mode === 'same-node' || !isPureFlat
          ? { ownership: { moduleId, path: targetPath, specificity: rule.nodes.length } }
          : {}),
        ...write
      };
      const classSelector = `.${className}`.repeat(classWeight);
      const emittedSelector =
        mode === 'same-node'
          ? `${ancestorPrefix}${lastPrefix}${classSelector}${lastSuffix}${rule.externalCondition!}`
          : `${ancestorPrefix}${lastPrefix}${classSelector}${lastSuffix} ${externalSuffix!}`;
      rules.push({
        kind: 'contextual-atom',
        identity,
        orderKey: createReadableAtomicName(identity),
        className,
        selector: selectorListBranch(rule, emittedSelector),
        wrappers: rule.conditions,
        layer: rule.layer,
        source: declaration.source
      });
    }
  }
}
