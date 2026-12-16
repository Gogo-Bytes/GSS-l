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
  const {
    rules,
    sameNodeAnchors,
    externalAnchors,
    moduleId,
    declarationFor,
    nameAllocator,
    roots,
    moduleOrder
  } = input;

  const renderAnchorPrefix = (rule: OwnedTargetBinding['rule'], targetPath: readonly string[]) => {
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
  };

  for (const { rule, targetPath } of sameNodeAnchors) {
    const scope = ensureScopePath(roots, targetPath);
    const ancestorPrefix = renderAnchorPrefix(rule, targetPath);
    const classWeight = 1 + (rule.extraClassWeight ?? 0);
    const lastNode = rule.nodes.at(-1)!;
    const { prefix: lastPrefix, suffix: lastSuffix } = renderNodeQualifiers(
      lastNode,
      moduleId,
      nameAllocator,
      roots
    );
    const isPureFlat = rule.nodes.length === 1 && isPureOwnershipRule(rule);

    for (const declaration of rule.declarations) {
      const write = declarationFor(declaration);
      if (!write) {
        continue;
      }
      const orderInfo = moduleOrder.get(declaration, { rule, targetPath });
      const stateDescriptor = isPureFlat
        ? `external-condition:${rule.externalCondition!}`
        : `external-condition:${ancestorPrefix}${lastPrefix}${lastSuffix}${rule.externalCondition!}`;

      const identity: PureDeclarationIdentity = {
        layer: rule.layer,
        condition: ruleCondition(rule),
        state: stateDescriptor,
        ...(classWeight > 1 ? { classWeight } : {}),
        ...orderInfo,
        ownership: { moduleId, path: targetPath, specificity: rule.nodes.length },
        ...write
      };
      const className = nameAllocator.createAtomicName(identity);
      scope.classNames.add(className);
      const ownedSelector = `${ancestorPrefix}${lastPrefix}${`.${className}`.repeat(classWeight)}${lastSuffix}${rule.externalCondition!}`;
      rules.push({
        kind: 'contextual-atom',
        identity,
        className,
        selector: selectorListBranch(rule, ownedSelector),
        wrappers: rule.conditions,
        layer: rule.layer,
        source: declaration.source
      });
    }
  }

  for (const { rule, targetPath } of externalAnchors) {
    const { selector, relation } = rule.externalTarget!;
    const edge = renderRelationCombinator(relation);
    const suffix = edge ? `${edge} ${selector}` : selector;
    const scope = ensureScopePath(roots, targetPath);
    const ancestorPrefix = renderAnchorPrefix(rule, targetPath);
    const classWeight = 1 + (rule.extraClassWeight ?? 0);
    const lastNode = rule.nodes.at(-1)!;
    const { prefix: lastPrefix, suffix: lastSuffix } = renderNodeQualifiers(
      lastNode,
      moduleId,
      nameAllocator,
      roots
    );
    const isShareableSingleAnchor = rule.nodes.length === 1 && isPureOwnershipRule(rule);

    for (const declaration of rule.declarations) {
      const write = declarationFor(declaration);
      if (!write) {
        continue;
      }
      const orderInfo = moduleOrder.get(declaration, { rule, targetPath });
      const stateDescriptor = isShareableSingleAnchor
        ? `external:${suffix}`
        : `external:${ancestorPrefix}${lastPrefix}${lastSuffix} ${suffix}`;

      const identity: PureDeclarationIdentity = {
        layer: rule.layer,
        condition: ruleCondition(rule),
        state: stateDescriptor,
        ...(classWeight > 1 ? { classWeight } : {}),
        ...orderInfo,
        // Single-node unconditional anchors without multi-node ancestry share atomic classes across files!
        ...(!isShareableSingleAnchor
          ? { ownership: { moduleId, path: targetPath, specificity: rule.nodes.length } }
          : {}),
        ...write
      };
      const className = nameAllocator.createAtomicName(identity);
      scope.classNames.add(className);
      const emittedSelector = `${ancestorPrefix}${lastPrefix}${`.${className}`.repeat(classWeight)}${lastSuffix} ${suffix}`;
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
