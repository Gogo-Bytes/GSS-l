import type { AtomicEmissionContext } from './atomic-emission-context.js';
import type { ParsedStyleRule } from '../domain/parsed-stylesheet.js';
import type { OwnedTargetBinding } from '../domain/order-occurrences.js';
import type { PureDeclarationIdentity } from '../domain/readable-name.js';
import type { GssDiagnostic } from '../public-types.js';
import { knownPropertyWrites } from '../domain/property-effects.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import { renderRelationCombinator } from './selector-rendering.js';
import { ensureScopePath } from './scope-exports.js';

/** Render admitted external selectors. External nodes do not become exported
 * scopes; overlap remains fail-closed until relation semantics are proved. */
export function emitExternalRules(input: AtomicEmissionContext & {
  id: string;
  orderedRules: ReadonlySet<ParsedStyleRule>;
  sameNodeAnchors: readonly OwnedTargetBinding[];
  externalAnchors: readonly OwnedTargetBinding[];
}): { diagnostics: readonly GssDiagnostic[] } | undefined {
  const { rules, sameNodeAnchors, externalAnchors, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  for (const { rule, targetPath } of sameNodeAnchors) {
    const scope = ensureScopePath(roots, targetPath);
    const ancestorMarkers = targetPath.slice(0, -1).map((_, index) => {
      const path = targetPath.slice(0, index + 1);
      const marker = nameAllocator.createScopeMarker(moduleId, path);
      ensureScopePath(roots, path).classNames.add(marker);
      return marker;
    });
    const effects = new Set<string>();
    for (const declaration of rule.declarations) {
      // Admission routes unknown properties away from external atomic emission.
      const declarationEffects = knownPropertyWrites(declaration.property)!;
      if (!input.orderedRules.has(rule) && declarationEffects.some((effect) => effects.has(effect))) {
        return { diagnostics: [{
          code: 'GSS1205', severity: 'error', phase: 'resolve', id: input.id,
          reason: 'ambiguous-coactive-state-conflict',
          message: 'Same-node external condition declarations have overlapping property effects.'
        }] };
      }
      declarationEffects.forEach((effect) => effects.add(effect));
      const write = declarationFor(declaration);
      if (!write) continue;
      const identity: PureDeclarationIdentity = {
        layer: rule.layer, condition: ruleCondition(rule),
        state: `external-condition:${rule.externalCondition!}`,
        ...(moduleOrder.get(declaration, { rule, targetPath }) ?? {}),
        ownership: { moduleId, path: targetPath, specificity: rule.nodes.length },
        ...write
      };
      const className = nameAllocator.createAtomicName(identity);
      scope.classNames.add(className);
      const ownedSelector = [...ancestorMarkers, className].map((marker) => `.${marker}`).join(' ');
      rules.push({
        kind: 'contextual-atom', identity, className,
        selector: selectorListBranch(rule, `${ownedSelector}${rule.externalCondition}`),
        wrappers: rule.conditions, layer: rule.layer, source: declaration.source
      });
    }
  }

  // External targets receive CSS but no exported scope or generated DOM class.
  // Keep overlapping effect families fail-closed until the contextual cascade
  // planner can prove a winner across external selector branches.
  const externalEffects = new Set<string>();
  for (const { rule, targetPath } of externalAnchors) {
    const { selector, relation } = rule.externalTarget!;
    const edge = renderRelationCombinator(relation);
    const suffix = edge ? `${edge} ${selector}` : selector;
    const scope = ensureScopePath(roots, targetPath);
    const ancestorMarkers = targetPath.slice(0, -1).map((_, index) => {
      const path = targetPath.slice(0, index + 1);
      const marker = nameAllocator.createScopeMarker(moduleId, path);
      ensureScopePath(roots, path).classNames.add(marker);
      return marker;
    });
    for (const declaration of rule.declarations) {
      const effects = knownPropertyWrites(declaration.property)!;
      if (!input.orderedRules.has(rule) && effects.some((effect) => externalEffects.has(effect))) {
        return { diagnostics: [{
          code: 'GSS1205', severity: 'error', phase: 'resolve', id: input.id,
          reason: 'ambiguous-coactive-state-conflict',
          message: 'External target declarations have overlapping property effects.'
        }] };
      }
      effects.forEach((effect) => externalEffects.add(effect));
      const write = declarationFor(declaration);
      if (!write) continue;
      const identity: PureDeclarationIdentity = {
        layer: rule.layer, condition: ruleCondition(rule),
        state: `external:${suffix}`,
        ...(moduleOrder.get(declaration, { rule, targetPath }) ?? {}),
        ownership: { moduleId, path: targetPath, specificity: rule.nodes.length },
        ...write
      };
      const className = nameAllocator.createAtomicName(identity);
      scope.classNames.add(className);
      rules.push({
        kind: 'contextual-atom', identity, className,
        selector: selectorListBranch(rule, `${[...ancestorMarkers, className].map((marker) => `.${marker}`).join(' ')} ${suffix}`),
        wrappers: rule.conditions, layer: rule.layer, source: declaration.source
      });
    }
  }

  return undefined;
}
