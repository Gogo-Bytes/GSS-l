import type { OwnedTargetBinding } from '../domain/order-occurrences.js';
import type { ParsedHasCondition, ParsedHasGroup } from '../domain/parsed-stylesheet.js';
import type { ObservedRelationIdentity } from '../domain/readable-name.js';
import type { AtomicEmissionContext } from './atomic-emission-context.js';
import { ruleCondition, selectorListBranch } from './condition-context.js';
import type { ObservedDeclarationIdentity } from './planned-declaration.js';
import { ensureScopePath } from './scope-exports.js';
import {
  renderNativeSelector,
  renderNodeQualifiers,
  renderObservedCombinator,
  renderRelationCombinator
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

function renderObservedAncestors(
  input: AtomicEmissionContext,
  rule: OwnedTargetBinding['rule'],
  targetPath: readonly string[]
): { ancestorPrefixSelector: string; hasRuntimeAncestors: boolean } {
  const { moduleId, nameAllocator, roots } = input;
  const hasRuntimeAncestors =
    rule.relations.some((r) => r !== 'descendant') ||
    rule.nodes
      .slice(0, -1)
      .some(
        (n) =>
          n.states.length > 0 ||
          n.attributes.length > 0 ||
          Boolean(n.tagPrefix) ||
          Boolean(n.externalQualifiers?.length) ||
          n.hasConditions.length > 0
      );

  if (!hasRuntimeAncestors || rule.nodes.length <= 1) {
    return { ancestorPrefixSelector: '', hasRuntimeAncestors };
  }
  const parts: string[] = [];
  for (let i = 0; i < rule.nodes.length - 1; i += 1) {
    const ancNode = rule.nodes[i]!;
    const ancPath = targetPath.slice(0, i + 1);
    const ancMarker = nameAllocator.createScopeMarker(moduleId, ancPath);
    ensureScopePath(roots, ancPath).classNames.add(ancMarker);
    const { prefix, suffix } = renderNodeQualifiers(ancNode, moduleId, nameAllocator, roots);
    const rel = renderRelationCombinator(rule.relations[i]!);
    parts.push(`${prefix}.${ancMarker}${suffix}${rel ? ` ${rel} ` : ' '}`);
  }
  return { ancestorPrefixSelector: parts.join(''), hasRuntimeAncestors };
}

function emitObservedSubject(input: AtomicEmissionContext, subject: OwnedTargetBinding): void {
  const { rules, moduleId, declarationFor, nameAllocator, roots, moduleOrder } = input;
  const { rule, targetPath } = subject;
  const wrappers = rule.conditions;
  const condition = ruleCondition(rule);
  const layer = rule.layer;
  const lastNode = rule.nodes.at(-1)!;
  const groups = lastNode.hasConditions;

  // The subject uses relation-specific markers and list witnesses below.
  const { prefix: subjectPrefix, suffix: subjectSuffix } = renderNodeQualifiers(
    { ...lastNode, hasConditions: [] },
    moduleId,
    nameAllocator,
    roots
  );
  const { ancestorPrefixSelector, hasRuntimeAncestors } = renderObservedAncestors(
    input,
    rule,
    targetPath
  );
  const subjectClassRepeat =
    (hasRuntimeAncestors ? 1 : rule.nodes.length) + (rule.extraClassWeight ?? 0);
  const effectiveCondition =
    subjectPrefix || subjectSuffix || ancestorPrefixSelector
      ? `${condition}|${ancestorPrefixSelector}|${subjectPrefix}|${subjectSuffix}`
      : condition;

  const renderBranch = (observation: ParsedHasCondition) =>
    renderObservedBranch(input, observation, layer, effectiveCondition, targetPath);

  // Pseudo-elements (`::before`) must follow `:has(...)` at the very end of the compound selector.
  const pseudoSuffix = lastNode.pseudoElement ? `::${lastNode.pseudoElement}` : '';
  const nonPseudoSubjectSuffix = pseudoSuffix
    ? subjectSuffix.slice(0, -pseudoSuffix.length)
    : subjectSuffix;

  if (groups.length !== 1) {
    emitMultiGroupObserved({
      rules,
      rule,
      targetPath,
      groups,
      wrappers,
      layer,
      effectiveCondition,
      ancestorPrefixSelector,
      subjectPrefix,
      nonPseudoSubjectSuffix,
      pseudoSuffix,
      subjectClassRepeat,
      moduleId,
      nameAllocator,
      roots,
      declarationFor,
      moduleOrder,
      renderBranch
    });
    return;
  }

  const observations = groups[0]!.alternatives;
  const branches = observations.map(renderBranch);
  const nativeList = branches
    .map(({ observedCombinator, observedSelector }) => `${observedCombinator}${observedSelector}`)
    .join(',');

  for (const { observation, relationIdentity, observedSelector, observedCombinator } of branches) {
    const subjectMarker = nameAllocator.createHasSubjectMarker(relationIdentity);
    ensureScopePath(roots, targetPath).classNames.add(subjectMarker);
    const witness =
      branches.length > 1 ? `:where(:has(${observedCombinator}${observedSelector}))` : '';
    const selector = `${ancestorPrefixSelector}${subjectPrefix}${`.${subjectMarker}`.repeat(subjectClassRepeat)}${nonPseudoSubjectSuffix}:has(${nativeList})${witness}${pseudoSuffix}`;

    for (const declaration of rule.declarations) {
      const write = declarationFor(declaration);
      if (!write) {
        continue;
      }
      const identity: ObservedDeclarationIdentity = {
        ...relationIdentity,
        ...moduleOrder.get(declaration, { rule, targetPath, observation }),
        ...write
      };
      rules.push({
        kind: 'contextual-atom',
        identity,
        className: subjectMarker,
        selector: selectorListBranch(rule, selector),
        wrappers,
        layer,
        source: declaration.source
      });
    }
  }
}

function emitMultiGroupObserved(input: {
  rules: AtomicEmissionContext['rules'];
  rule: OwnedTargetBinding['rule'];
  targetPath: readonly string[];
  groups: readonly ParsedHasGroup[];
  wrappers: OwnedTargetBinding['rule']['conditions'];
  layer: string | null;
  effectiveCondition: string;
  ancestorPrefixSelector: string;
  subjectPrefix: string;
  nonPseudoSubjectSuffix: string;
  pseudoSuffix: string;
  subjectClassRepeat: number;
  moduleId: string;
  nameAllocator: AtomicEmissionContext['nameAllocator'];
  roots: AtomicEmissionContext['roots'];
  declarationFor: AtomicEmissionContext['declarationFor'];
  moduleOrder: AtomicEmissionContext['moduleOrder'];
  renderBranch: (observation: ParsedHasCondition) => {
    observedSelector: string;
    observedCombinator: string;
  };
}): void {
  const {
    rules,
    rule,
    targetPath,
    groups,
    wrappers,
    layer,
    effectiveCondition,
    ancestorPrefixSelector,
    subjectPrefix,
    nonPseudoSubjectSuffix,
    pseudoSuffix,
    subjectClassRepeat,
    moduleId,
    nameAllocator,
    roots,
    declarationFor,
    moduleOrder,
    renderBranch
  } = input;
  const subjectMarker = nameAllocator.createScopeMarker(moduleId, targetPath);
  ensureScopePath(roots, targetPath).classNames.add(subjectMarker);
  const conditions = groups.map((group) => {
    const alternatives = group.alternatives.map((observation) => {
      const { observedCombinator, observedSelector } = renderBranch(observation);
      return observedCombinator + observedSelector;
    });
    return `:has(${alternatives.join(',')})`;
  });
  const selector = `${ancestorPrefixSelector}${subjectPrefix}${`.${subjectMarker}`.repeat(subjectClassRepeat)}${nonPseudoSubjectSuffix}${conditions.join('')}${pseudoSuffix}`;
  for (const declaration of rule.declarations) {
    const write = declarationFor(declaration);
    if (!write) {
      continue;
    }
    rules.push({
      kind: 'contextual-atom',
      className: subjectMarker,
      selector: selectorListBranch(rule, selector),
      wrappers,
      layer,
      source: declaration.source,
      identity: {
        moduleId,
        layer,
        condition: effectiveCondition,
        subjectPath: targetPath,
        hasConditions: groups,
        ...moduleOrder.get(declaration, { rule, targetPath }),
        ...write
      }
    });
  }
}

function renderObservedBranch(
  input: AtomicEmissionContext,
  observation: ParsedHasCondition,
  layer: string | null,
  effectiveCondition: string,
  targetPath: readonly string[]
) {
  const { moduleId, nameAllocator, roots } = input;
  const relationIdentity: ObservedRelationIdentity = {
    moduleId,
    layer,
    condition: effectiveCondition,
    subjectPath: targetPath,
    relation: observation.relation,
    ...(observation.observedClass ? { observedClass: observation.observedClass } : {}),
    ...(observation.observedState ? { observedState: observation.observedState } : {}),
    ...(observation.observedResidual ? { observedResidual: observation.observedResidual } : {})
  };
  const observedSelector = observation.observedClass
    ? (() => {
        const observedMarker = nameAllocator.createObservedMarker(relationIdentity);
        ensureScopePath(roots, [observation.observedClass]).classNames.add(observedMarker);
        return `.${observedMarker}${observation.observedState ? `:${observation.observedState}` : ''}`;
      })()
    : renderNativeSelector(observation.observedResidual!, moduleId, nameAllocator, roots);
  const observedCombinator = renderObservedCombinator(observation.relation);
  return { observation, relationIdentity, observedSelector, observedCombinator };
}
