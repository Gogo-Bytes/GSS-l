import { serializeString } from '../domain/css-syntax.js';
import { fontFamilyKey } from '../domain/declaration-name.js';
import { discardInvalidBoxWrites, expandSafeBoxRules } from '../domain/expand-safe-box.js';
import type {
  ParsedCondition,
  ParsedDeclaration,
  ParsedGlobalStyleRule,
  ParsedRawAtRuleBlock,
  ParsedStyleRule,
  ParsedKeyframesRegistration,
  SourceSpan
} from '../domain/parsed-stylesheet.js';
import type { OrderableRule } from '../domain/rule-order-planner.js';
import { planModuleRelations } from '../domain/plan-module-relations.js';
import { sameConditions } from '../domain/plan-structural-relations.js';
import { isPureOwnershipRule } from '../domain/rule-classification.js';
import {
  declarationSequence,
  groupAdjacentDeclarations,
  planDeclarationSequences
} from '../domain/validate-declarations.js';
import type {
  GssCompilerConfig,
  GssDiagnostic,
  ReplaceStylesheetInput,
  StyleModuleArtifact
} from '../public-types.js';
import { bindCssAssets, type AssetUrlResolver } from './asset-values.js';
import { emitAtomicRules } from './atomic-emission.js';
import { analyzeCompatibility } from './compatibility-analysis.js';
import type { CompatibilityTransformer } from './compatibility-transformer.js';
import { selectorListBranch } from './condition-context.js';
import type { CssParserPort, ParsedStylesheet } from './css-parser-port.js';
import { toLogicalModuleId } from './module-identity.js';
import type { NameAllocatorPort } from './name-allocator.js';
import type { PlannedDeclaration } from './planned-declaration.js';
import { prepareStyleBlock, renderWrappedCss, type CssWrapper } from './render-wrapped-css.js';
import { planResource, type PlannedResource } from './resource-planning.js';
import { renderModuleCode, toScopeExports, type MutableScopeNode } from './scope-exports.js';
import { bindScopeConditions, renderNativeSelector } from './selector-rendering.js';
import { collectAssetDependencies } from './stylesheet-assets.js';

type PreservedRule = ParsedGlobalStyleRule & ParsedStyleRule;
type ResourceDefinition = NonNullable<ParsedRawAtRuleBlock['definition']>;

export type PlannedGlobalBlock = {
  wrappers?: readonly CssWrapper[];
  order?: OrderableRule;
  definition?: ResourceDefinition & { conditions: readonly ParsedCondition[] };
  moduleId: string;
  /** Only present for an import, even if no layer statement precedes it. */
  layersBeforeImport?: readonly string[];
  layer: string | null;
  source: SourceSpan;
  sourceOrdinal: number;
  declarationOffsets: readonly number[];
  css: string;
  renderCss?: (resolve: AssetUrlResolver) => string;
};

type ResourceRegistration = ResourceDefinition & { exclusive: boolean; source: SourceSpan };

export type ModuleContribution = {
  artifact: StyleModuleArtifact;
  rules: readonly PlannedDeclaration[];
  preservedBlocks: readonly PlannedGlobalBlock[];
  declaredLayers: readonly string[];
  resources: readonly PlannedResource[];
  registrations: ReadonlyMap<string, ResourceRegistration>;
  diagnostics: readonly GssDiagnostic[];
  sourceText: string;
};

export function prepareContribution(
  config: GssCompilerConfig,
  input: ReplaceStylesheetInput,
  cssParser: CssParserPort,
  nameAllocator: NameAllocatorPort,
  compatibility?: CompatibilityTransformer
): ModuleContribution | { diagnostics: readonly GssDiagnostic[] } {
  if (config.compatibilityTargetStages !== undefined && compatibility === undefined) {
    return {
      diagnostics: [
        {
          code: 'GSS1403',
          severity: 'error',
          phase: 'validate',
          id: input.id,
          reason: 'invalid-compatibility-target',
          message: 'Host CSS compatibility targets are invalid or unsupported.'
        }
      ]
    };
  }

  const moduleId = toLogicalModuleId(config.projectRoot, input.id);
  const parsed = cssParser.parseStylesheet(input.id, input.source, moduleId);
  if (parsed.diagnostics.some(({ severity }) => severity === 'error')) {
    return { diagnostics: parsed.diagnostics };
  }

  for (const externalName of parsed.externalClassNames ?? []) {
    nameAllocator.reserveExternalName(externalName);
  }

  const assetBindingResult = bindAssetReferences(input, parsed);
  if ('diagnostics' in assetBindingResult) {
    return assetBindingResult;
  }
  const bindings = assetBindingResult.bindings;

  if (moduleId === undefined) {
    return {
      diagnostics: [
        {
          code: 'GSS1401',
          severity: 'error',
          phase: 'validate',
          id: input.id,
          message: 'Cannot derive a project-relative GSS Module id.',
          reason: 'non-relative-module-identity',
          suggestion: 'Use an absolute projectRoot and a source on the same filesystem root.'
        }
      ]
    };
  }

  const roots = new Map<string, MutableScopeNode>();
  const bindScopes = bindScopeConditions(moduleId, nameAllocator, roots);
  const resourceResult = collectPlannedResources(
    parsed,
    input.id,
    moduleId,
    bindings,
    bindScopes,
    compatibility
  );
  if ('diagnostics' in resourceResult) {
    return resourceResult;
  }
  const { resources } = resourceResult;

  // Preserved selectors compete without claiming a static ownership path.
  const groupedGlobalRules = groupAdjacentDeclarations(
    (parsed.globalRules ?? []).map((rule) => ({ ...bindScopes(rule), nodes: [], relations: [] }))
  );
  const context = {
    moduleId,
    parsed,
    groupedGlobalRules,
    bindings,
    bindScopes,
    nameAllocator,
    roots,
    ...(compatibility ? { compatibility } : {})
  };
  const { moduleOrder, ...emission } = planAndEmitModuleRules({ ...context, config });
  const preservedBlocks = buildPreservedBlocks({ ...context, moduleOrder });

  return buildContributionResult({
    input,
    moduleId,
    parsed,
    ...emission,
    preservedBlocks,
    resources,
    roots,
    nameAllocator
  });
}

function buildContributionResult(params: {
  input: ReplaceStylesheetInput;
  moduleId: string;
  parsed: ParsedStylesheet;
  rules: ReturnType<typeof emitAtomicRules>['rules'];
  preservedBlocks: PlannedGlobalBlock[];
  resources: PlannedResource[];
  roots: Map<string, MutableScopeNode>;
  nameAllocator: NameAllocatorPort;
  getPhysicalDeclarations: ReturnType<typeof analyzeCompatibility>['getPhysicalDeclarations'];
  getDeclarationOffsets: ReturnType<typeof analyzeCompatibility>['getDeclarationOffsets'];
}): ModuleContribution {
  const {
    input,
    moduleId,
    parsed,
    rules,
    preservedBlocks,
    resources,
    roots,
    nameAllocator,
    getPhysicalDeclarations,
    getDeclarationOffsets
  } = params;
  const exports = toScopeExports(roots, nameAllocator.identities);
  const artifact: StyleModuleArtifact = {
    id: input.id,
    scopeSchema: { moduleId, exports },
    moduleCode: renderModuleCode(exports),
    dependencies: collectAssetDependencies(parsed),
    compilationMode: 'atomic',
    fallbackReasons: []
  };
  return {
    artifact,
    rules: rules.map((rule) => ({
      ...rule,
      physicalDeclarations: getPhysicalDeclarations(rule.identity)!,
      declarationOffsets: getDeclarationOffsets(rule.source)!
    })),
    preservedBlocks,
    declaredLayers: parsed.declaredLayers ?? [],
    resources,
    registrations: collectRegistrations(parsed),
    diagnostics: [],
    sourceText: input.source
  };
}

function collectRegistrations(parsed: ParsedStylesheet) {
  const registrations = new Map<string, ResourceRegistration>();
  const record = ({ kind, name }: ResourceDefinition, source: SourceSpan, conditional = false) => {
    const key = `${kind}:${kind === 'font-face' ? fontFamilyKey(name) : name}`;
    const exclusive = kind !== 'property' || conditional;
    const previous = registrations.get(key);
    // Point at a conditional registration rather than a shareable base in the same file.
    if (!previous || (exclusive && !previous.exclusive)) {
      registrations.set(key, { kind, name, exclusive, source });
    }
  };
  for (const resource of parsed.resources) {
    record(resource, resource.source);
  }
  for (const { definition, conditions, source } of parsed.rawAtRules ?? []) {
    if (definition) {
      record(definition, source, conditions.length > 0);
    }
  }
  return registrations;
}

function bindAssetReferences(
  input: ReplaceStylesheetInput,
  parsed: ParsedStylesheet
): { bindings: Map<string, string> } | { diagnostics: readonly GssDiagnostic[] } {
  const bindings = new Map<string, string>();
  const discoveredUrls = new Set(collectAssetDependencies(parsed));
  for (const { url, identity } of input.assetReferences ?? []) {
    const isValid =
      typeof url === 'string' &&
      typeof identity === 'string' &&
      url.length > 0 &&
      identity.length > 0 &&
      discoveredUrls.has(url) &&
      (!bindings.has(url) || bindings.get(url) === identity);
    if (!isValid) {
      return {
        diagnostics: [
          {
            code: 'GSS1501',
            severity: 'error',
            phase: 'validate',
            id: input.id,
            message: `Invalid or conflicting Asset reference for ${url}.`,
            reason: 'invalid-asset-reference',
            suggestion: 'Bind discovered URLs to non-empty, unambiguous logical identities.'
          }
        ]
      };
    }
    bindings.set(url, identity);
  }
  return { bindings };
}

function collectPlannedResources(
  parsed: ParsedStylesheet,
  id: string,
  moduleId: string,
  bindings: ReadonlyMap<string, string>,
  bindScopes: ReturnType<typeof bindScopeConditions>,
  compatibility?: CompatibilityTransformer
): { resources: PlannedResource[] } | { diagnostics: readonly GssDiagnostic[] } {
  const plannedResources = parsed.resources.map((resource) =>
    planResource(
      resource.kind === 'keyframes' ? bindScopes(resource) : resource,
      moduleId,
      bindings,
      compatibility
    )
  );
  const resources: PlannedResource[] = [];
  const keyframeRegistrations = new Map<
    string,
    { identity: string; resource: ParsedKeyframesRegistration }[]
  >();
  for (const [index, resource] of parsed.resources.entries()) {
    const planned = plannedResources[index];
    if (!planned) {
      continue;
    }
    resources.push(planned);
    if (resource.kind !== 'keyframes') {
      continue;
    }
    const previous = keyframeRegistrations.get(resource.name) ?? [];
    if (
      previous.some(
        (entry) =>
          entry.identity !== planned.identity &&
          entry.resource.layer === resource.layer &&
          sameConditions(entry.resource.conditions, resource.conditions)
      )
    ) {
      return {
        diagnostics: [
          {
            code: 'GSS1301',
            severity: 'error',
            phase: 'registry',
            id,
            reason: 'conflicting-global-resource',
            message: `Keyframe ${resource.name} has conflicting registrations in the same condition scope.`
          }
        ]
      };
    }
    previous.push({ identity: planned.identity, resource });
    keyframeRegistrations.set(resource.name, previous);
  }
  return { resources };
}

function preservedSlots(
  rule: PreservedRule,
  order: ReturnType<typeof emitAtomicRules>['moduleOrder']
): ReadonlyMap<number, readonly ParsedDeclaration[]> {
  if (!rule.hasLocalClassRefs || !rule.declarations.length) {
    return new Map([[0, rule.declarations]]);
  }
  const slots = new Map<number, ParsedDeclaration[]>();
  for (const declaration of rule.declarations) {
    const { orderSlot } = order.get(declaration, { rule, targetPath: [] });
    const group = slots.get(orderSlot) ?? [];
    group.push(declaration);
    slots.set(orderSlot, group);
  }
  return slots;
}

function buildPreservedBlocks(input: {
  moduleOrder: ReturnType<typeof emitAtomicRules>['moduleOrder'];
  parsed: ParsedStylesheet;
  groupedGlobalRules: readonly PreservedRule[];
  moduleId: string;
  bindings: ReadonlyMap<string, string>;
  bindScopes: ReturnType<typeof bindScopeConditions>;
  nameAllocator: NameAllocatorPort;
  roots: Map<string, MutableScopeNode>;
  compatibility?: CompatibilityTransformer;
}): PlannedGlobalBlock[] {
  const {
    parsed,
    groupedGlobalRules,
    moduleId,
    bindings,
    bindScopes,
    nameAllocator,
    roots,
    compatibility
  } = input;
  const preservedBlocks: PlannedGlobalBlock[] = [];

  for (const globalRule of groupedGlobalRules) {
    const renderedSelector = globalRule.hasLocalClassRefs
      ? renderNativeSelector(globalRule.selector, moduleId, nameAllocator, roots)
      : globalRule.selector;
    for (const [slot, declarations] of preservedSlots(globalRule, input.moduleOrder)) {
      const physical = declarations.flatMap(declarationSequence).flatMap((decl) => {
        const expanded = compatibility ? compatibility.expand(decl) : [decl];
        return (expanded ?? [decl]).map((entry) => ({
          entry,
          offset: decl.source.start
        }));
      });
      const block = prepareStyleBlock(
        [
          `${selectorListBranch(globalRule, renderedSelector)} {`,
          ...physical.map(
            ({ entry: { property, value, important } }) =>
              `  ${property}: ${value}${important ? ' !important' : ''};`
          ),
          '}'
        ],
        globalRule.conditions,
        globalRule.layer
      );
      preservedBlocks.push({
        moduleId,
        ...(slot
          ? {
              order: {
                layer: globalRule.layer,
                wrappers: globalRule.conditions,
                identity: { property: declarations[0]!.property, orderSlot: slot },
                orderKey: moduleId
              }
            }
          : {}),
        layer: globalRule.layer,
        source: globalRule.source,
        sourceOrdinal: globalRule.sourceOrdinal,
        declarationOffsets: physical.map(({ offset }) => offset),
        ...block,
        ...bindCssAssets(block.css, bindings)
      });
    }
  }

  for (const rawBlock of (parsed.rawAtRules ?? []).map(bindScopes)) {
    const css = renderWrappedCss([rawBlock.css], rawBlock.conditions, rawBlock.layer);
    const ref = rawBlock.importReference;
    const identity = ref && bindings.get(ref.url);
    preservedBlocks.push({
      moduleId,
      layer: rawBlock.layer,
      ...(rawBlock.definition
        ? { definition: { ...rawBlock.definition, conditions: rawBlock.conditions } }
        : {}),
      source: rawBlock.source,
      sourceOrdinal: rawBlock.sourceOrdinal,
      declarationOffsets: [],
      css,
      ...(ref
        ? {
            layersBeforeImport: ref.precedingLayers,
            ...(identity
              ? {
                  renderCss: (resolve: AssetUrlResolver) =>
                    css.slice(0, ref.start) +
                    `url(${serializeString(resolve(identity))})` +
                    css.slice(ref.end)
                }
              : {})
          }
        : bindCssAssets(css, bindings))
    });
  }

  preservedBlocks.sort((a, b) => a.sourceOrdinal - b.sourceOrdinal);
  return preservedBlocks;
}

function planAndEmitModuleRules(input: {
  moduleId: string;
  config: GssCompilerConfig;
  parsed: ParsedStylesheet;
  groupedGlobalRules: readonly PreservedRule[];
  bindings: ReadonlyMap<string, string>;
  bindScopes: ReturnType<typeof bindScopeConditions>;
  nameAllocator: NameAllocatorPort;
  roots: Map<string, MutableScopeNode>;
  compatibility?: CompatibilityTransformer;
}) {
  const {
    moduleId,
    config,
    parsed,
    groupedGlobalRules,
    bindings,
    bindScopes,
    nameAllocator,
    roots,
    compatibility
  } = input;
  const groupedRules = groupAdjacentDeclarations(parsed.rules.map(bindScopes));
  const allowBoxExpansion =
    !compatibility &&
    groupedRules.every(
      (rule) => rule.externalTarget === undefined && rule.externalCondition === undefined
    );
  const cleanedRules = discardInvalidBoxWrites(groupedRules, allowBoxExpansion);
  const preservedLocalRules = groupedGlobalRules.filter((rule) => rule.hasLocalClassRefs);
  const { orderedRules } = planDeclarationSequences([...cleanedRules, ...preservedLocalRules]);
  const semanticRules =
    allowBoxExpansion &&
    cleanedRules.every((rule) => !orderedRules.has(rule) && isPureOwnershipRule(rule))
      ? expandSafeBoxRules(cleanedRules)
      : cleanedRules;

  const externalRules = semanticRules.filter((rule) => rule.externalTarget !== undefined);
  const sameNodeRules = semanticRules.filter((rule) => rule.externalCondition !== undefined);
  const localRules = semanticRules.filter(
    (rule) => rule.externalTarget === undefined && rule.externalCondition === undefined
  );
  const relationPlanning = planModuleRelations(localRules, semanticRules, orderedRules);
  const compatibilityAnalysis = analyzeCompatibility(
    [...(compatibility ? groupedRules : semanticRules), ...groupedGlobalRules],
    bindings,
    compatibility
  );
  const { rules, moduleOrder } = emitAtomicRules({
    preservedLocalRules,
    moduleId,
    config,
    semanticRules,
    localRules,
    sameNodeRules,
    externalRules,
    relationPlan: relationPlanning.plan,
    declarationFor: compatibilityAnalysis.atomicDeclarationFor(groupedRules),
    nameAllocator,
    roots
  });
  return {
    rules,
    moduleOrder,
    getPhysicalDeclarations: compatibilityAnalysis.getPhysicalDeclarations,
    getDeclarationOffsets: compatibilityAnalysis.getDeclarationOffsets
  };
}
