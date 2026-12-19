import { hasNodeDomTests } from '../domain/rule-classification.js';
import type { OwnedTargetBinding } from '../domain/order-occurrences.js';
import type { ParsedHasCondition } from '../domain/parsed-stylesheet.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import { bindClassMarker, ensureScopePath } from './scope-exports.js';
import {
  renderNativeSelector,
  renderNodeQualifiers,
  renderObservedCombinator,
  renderAnchorPrefix
} from './selector-rendering.js';

export function emitObservedRules(
  input: AtomicEmissionContext & {
    subjects: readonly OwnedTargetBinding[];
  }
): void {
  for (const subject of input.subjects) {
    emitObservedSubject(input, subject);
  }
}

function emitObservedSubject(input: AtomicEmissionContext, subject: OwnedTargetBinding): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  const { rule, targetPath } = subject;
  const wrappers = rule.conditions;
  const condition = ruleCondition(rule);
  const layer = rule.layer;
  const lastNode = rule.nodes.at(-1)!;
  const groups = lastNode.hasConditions;

  const {
    prefix: subjectPrefix,
    subjectSuffix: nonPseudoSubjectSuffix,
    pseudoSuffix
  } = renderNodeQualifiers({ ...lastNode, hasConditions: [] }, moduleId, nameAllocator, roots);
  const hasRuntimeAncestors =
    rule.relations.some((r) => r !== 'descendant') ||
    rule.nodes.slice(0, -1).some((node) => hasNodeDomTests(node) || node.hasConditions.length > 0);

  const ancestorPrefixSelector = hasRuntimeAncestors
    ? renderAnchorPrefix(input, rule, targetPath)
    : '';
  const subjectClassRepeat =
    (hasRuntimeAncestors ? 1 : rule.nodes.length) + (rule.extraClassWeight ?? 0);
  const renderBranch = (observation: ParsedHasCondition) =>
    renderObservedBranch(input, observation);
  const lists = groups.map((group) => group.alternatives.map(renderBranch));
  const conditions = lists
    .map((branches) => `:has(${branches.map((branch) => branch.selector).join(',')})`)
    .join('');
  const branches = lists.length === 1 ? lists[0]! : [undefined];
  const scope = ensureScopePath(roots, targetPath);
  for (const branch of branches) {
    const witness = branch && branches.length > 1 ? `:where(:has(${branch.selector}))` : '';
    const suffix = nonPseudoSubjectSuffix + conditions + witness + pseudoSuffix;
    const binding = {
      layer,
      condition,
      state: 'observed:' + JSON.stringify([rule.nodes, rule.relations, branch?.observation]),
      ownership: { moduleId, path: targetPath, specificity: subjectClassRepeat }
    };
    for (const declaration of rule.declarations) {
      const write = declarationFor(declaration);
      if (!write) {
        continue;
      }
      const order = moduleOrder.get(declaration, {
        rule,
        targetPath,
        ...(branch ? { observation: branch.observation } : {})
      });
      const identity = { ...binding, ...order, ...write };
      let className: string;
      if (!hasRuntimeAncestors && targetPath.length > 1) {
        className = nameAllocator.createAtomicName(identity);
        (scope.inheritedAtoms ??= new Set()).add(className);
      } else {
        className = bindClassMarker(roots, moduleId, nameAllocator, targetPath);
      }
      const selector = `${ancestorPrefixSelector}${subjectPrefix}${`.${className}`.repeat(subjectClassRepeat)}${suffix}`;
      rules.push({
        kind: 'contextual-atom',
        identity,
        className,
        selector: selectorListBranch(rule, selector),
        wrappers,
        layer,
        source: declaration.source
      });
    }
  }
}

function renderObservedBranch(input: AtomicEmissionContext, observation: ParsedHasCondition) {
  const { moduleId, nameAllocator, roots } = input;
  const observedSelector = observation.observedClass
    ? (() => {
        const observedMarker = bindClassMarker(roots, moduleId, nameAllocator, [
          observation.observedClass!
        ]);
        return `.${observedMarker}${observation.observedState ? `:${observation.observedState}` : ''}`;
      })()
    : renderNativeSelector(observation.observedResidual!, moduleId, nameAllocator, roots);
  const observedCombinator = renderObservedCombinator(observation.relation);
  return { observation, selector: observedCombinator + observedSelector };
}
