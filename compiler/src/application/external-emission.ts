import type { OwnedTargetBinding } from '../domain/order-occurrences.js';
import type { PureDeclarationIdentity } from '../domain/readable-name.js';
import { isPureOwnershipRule } from '../domain/rule-classification.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import { ensureScopePath } from './scope-exports.js';
import { renderNodeQualifiers, renderRelationCombinator } from './selector-rendering.js';

/**
 * Emit external-condition (`.editor:global(.active)`) and external-target (`.card p`, `.card > ul > li`, `.editor :global(.ext)`) rules.
 * Single-node unconditional anchors omit `moduleId` when unranked, enabling cross-file atomic sharing even for bare-tag descendants!
 */
export function emitExternalRules(
  input: AtomicEmissionContext & {
    sameNodeAnchors: readonly OwnedTargetBinding[];
    externalAnchors: readonly OwnedTargetBinding[];
  }
): void {
  emitAnchorGroup(input, input.sameNodeAnchors, 'same-node');
  emitAnchorGroup(input, input.externalAnchors, 'external');
}

function renderAnchorPrefix(
  input: AtomicEmissionContext,
  rule: OwnedTargetBinding['rule'],
  targetPath: readonly string[]
): string {
  const { moduleId, nameAllocator, roots } = input;
  const parts: string[] = [];
  for (let index = 0; index < targetPath.length - 1; index += 1) {
    const path = targetPath.slice(0, index + 1);
    const marker = nameAllocator.createScopeMarker(moduleId, path);
    ensureScopePath(roots, path).classNames.add(marker);
    const node = rule.nodes[index]!;
    const { prefix, suffix } = renderNodeQualifiers(node, moduleId, nameAllocator, roots);
    const rel = renderRelationCombinator(rule.relations[index]!);
    parts.push(`${prefix}.${marker}${suffix}${rel ? ` ${rel} ` : ' '}`);
  }
  return parts.join('');
}

function emitAnchorGroup(
  input: AtomicEmissionContext,
  anchors: readonly OwnedTargetBinding[],
  mode: 'same-node' | 'external'
): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  for (const { rule, targetPath } of anchors) {
    const scope = ensureScopePath(roots, targetPath);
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
      const stateDescriptor =
        mode === 'same-node'
          ? isPureFlat
            ? `external-condition:${rule.externalCondition!}`
            : `external-condition:${ancestorPrefix}${lastPrefix}${lastSuffix}${rule.externalCondition!}`
          : isPureFlat
            ? `external:${externalSuffix!}`
            : `external:${ancestorPrefix}${lastPrefix}${lastSuffix} ${externalSuffix!}`;

      const identity: PureDeclarationIdentity = {
        layer: rule.layer,
        condition: ruleCondition(rule),
        state: stateDescriptor,
        ...(classWeight > 1 ? { classWeight } : {}),
        ...orderInfo,
        // Single-node unconditional external anchors share atomic classes across files.
        ...(mode === 'same-node' || !isPureFlat
          ? { ownership: { moduleId, path: targetPath, specificity: rule.nodes.length } }
          : {}),
        ...write
      };
      const className = nameAllocator.createAtomicName(identity);
      scope.classNames.add(className);
      const classSelector = `.${className}`.repeat(classWeight);
      const emittedSelector =
        mode === 'same-node'
          ? `${ancestorPrefix}${lastPrefix}${classSelector}${lastSuffix}${rule.externalCondition!}`
          : `${ancestorPrefix}${lastPrefix}${classSelector}${lastSuffix} ${externalSuffix!}`;
      rules.push({
        kind: 'contextual-atom',
        identity,
        className,
        selector: selectorListBranch(rule, emittedSelector),
        wrappers: rule.conditions,
        layer: rule.layer,
        source: declaration.source
      });
    }
  }
}
