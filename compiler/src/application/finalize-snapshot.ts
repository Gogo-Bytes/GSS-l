import { compareCodeUnits } from '../domain/compare-code-units.js';
import { compareRuleOrder } from '../domain/rule-order-planner.js';
import type {
  FinalizedGssSnapshot,
  FinalizeGssOptions,
  GssCompilerConfig
} from '../public-types.js';
import { renderAssetValue, type AssetUrlResolver } from './asset-values.js';
import { renderCssWithSourceMap, type CssMapBlock } from './css-source-map.js';
import type { ModuleContribution } from './module-contribution.js';
import type { PlannedDeclaration } from './planned-declaration.js';
import { renderWrappedCss } from './render-wrapped-css.js';
import type { PlannedResource } from './resource-planning.js';

export function finalizeSnapshot(
  modules: ReadonlyMap<string, ModuleContribution>,
  generation: number,
  config: GssCompilerConfig,
  options?: FinalizeGssOptions
): FinalizedGssSnapshot {
  const urls = new Map<string, string>();
  const resolve: AssetUrlResolver = (identity) => {
    if (urls.has(identity)) return urls.get(identity)!;
    const url = options?.resolveAssetUrl?.(identity);
    if (typeof url !== 'string' || url.length === 0) {
      throw new Error(`Missing output URL for GSS Asset ${identity}.`);
    }
    urls.set(identity, url);
    return url;
  };

  const sourceTexts = new Map(
    [...modules.values()].map(({ artifact, sourceText }) => [
      artifact.scopeSchema.moduleId,
      sourceText
    ] as const)
  );

  // Merge configured layers with any authored `@layer a, b;` statements in deterministic module order.
  const sortedContributions = [...modules.values()].sort((a, b) =>
    compareCodeUnits(a.artifact.scopeSchema.moduleId, b.artifact.scopeSchema.moduleId)
  );
  const effectiveLayers: string[] = [...(config.layers ?? [])];
  for (const contribution of sortedContributions) {
    for (const layerName of contribution.declaredLayers ?? []) {
      if (!effectiveLayers.includes(layerName)) {
        effectiveLayers.push(layerName);
      }
    }
  }
  const effectiveOrderConfig: GssCompilerConfig =
    effectiveLayers.length > 0 ? { ...config, layers: effectiveLayers } : config;

  type Origin = {
    moduleId: string;
    offset: number;
    end: number;
    declarationOffsets?: readonly number[];
    descriptorOffsets?: ReadonlyMap<string, number>;
    frameOffsets?: NonNullable<PlannedResource['frameOffsets']>;
  };

  const uniqueResources = new Map<
    string,
    {
      resource: PlannedResource;
      sources: Set<string>;
      origins: Origin[];
    }
  >();

  for (const contribution of modules.values()) {
    for (const resource of contribution.resources) {
      const registered = uniqueResources.get(resource.identity) ?? {
        resource,
        sources: new Set<string>(),
        origins: []
      };
      registered.sources.add(contribution.artifact.scopeSchema.moduleId);
      registered.origins.push({
        moduleId: contribution.artifact.scopeSchema.moduleId,
        offset: resource.source.start,
        end: resource.source.end,
        ...(resource.descriptorOffsets ? { descriptorOffsets: resource.descriptorOffsets } : {}),
        ...(resource.frameOffsets ? { frameOffsets: resource.frameOffsets } : {})
      });
      uniqueResources.set(resource.identity, registered);
    }
  }

  const orderedResources = [...uniqueResources.values()].sort((left, right) =>
    compareCodeUnits(left.resource.identity, right.resource.identity)
  );

  const uniqueRules = new Map<
    string,
    {
      rule: PlannedDeclaration;
      sources: Set<string>;
      origins: Origin[];
    }
  >();

  for (const contribution of modules.values()) {
    for (const rule of contribution.rules) {
      const identityKey = canonicalRuleDedupKey(rule);
      const registered = uniqueRules.get(identityKey) ?? {
        rule,
        sources: new Set<string>(),
        origins: []
      };
      registered.sources.add(contribution.artifact.scopeSchema.moduleId);
      registered.origins.push({
        moduleId: contribution.artifact.scopeSchema.moduleId,
        offset: rule.declarationOffsets?.[0] ?? rule.source.start,
        end: rule.source.end,
        ...(rule.declarationOffsets ? { declarationOffsets: rule.declarationOffsets } : {})
      });
      uniqueRules.set(identityKey, registered);
    }
  }

  const orderedRules = [...uniqueRules.values()].sort((left, right) =>
    compareRuleOrder(left.rule, right.rule, effectiveOrderConfig)
  );

  const orderedGlobalBlocks = sortedContributions.flatMap(({ preservedBlocks }) => preservedBlocks);

  const explicitPreludeLayers = config.layers?.length
    ? config.layers
    : effectiveLayers.length > 1
      ? effectiveLayers
      : [];
  const layerPrelude =
    explicitPreludeLayers.length > 0 ? `@layer ${explicitPreludeLayers.join(', ')};` : '';

  const compareOrigins = (a: Origin, b: Origin) =>
    compareCodeUnits(a.moduleId, b.moduleId) || a.offset - b.offset || a.end - b.end;
  const primary = (origins: readonly Origin[]) => [...origins].sort(compareOrigins)[0]!;
  const manifestOrigins = (origins: readonly Origin[]) => [
    ...new Map(
      [...origins].sort(compareOrigins).map(({ moduleId, offset, end }) => [
        `${moduleId}\0${offset}\0${end}`,
        { moduleId, range: { start: offset, end } }
      ] as const)
    ).values()
  ];

  const fontsInCssOrder = orderedResources
    .filter(({ resource }) => resource.kind === 'font-face')
    .map((entry) => ({
      entry,
      last: entry.origins.reduce((a, b) => (compareOrigins(a, b) > 0 ? a : b))
    }))
    .sort((a, b) => compareOrigins(a.last, b.last));

  let nextFont = 0;
  const cssResources = orderedResources.map((entry) =>
    entry.resource.kind === 'font-face' ? fontsInCssOrder[nextFont++]!.entry : entry
  );

  const sections: CssMapBlock[][] = [
    layerPrelude ? [{ css: layerPrelude }] : [],
    cssResources.map(({ resource, origins }) => ({
      css: resource.renderCss?.(resolve) ?? resource.css,
      origin: primary(origins)
    })),
    orderedGlobalBlocks.map(({ css, renderCss, moduleId, source, declarationOffsets }) => ({
      css: renderCss?.(resolve) ?? css,
      origin: { moduleId, offset: source.start, declarationOffsets }
    })),
    orderedRules.map(({ rule, origins }) => ({
      css: renderRule(rule, resolve),
      origin: primary(origins),
      declarationPositions: rule.declarationOffsets === undefined
    }))
  ];

  const rendered = renderCssWithSourceMap(sections, sourceTexts);
  const atomicModules = [...modules.values()].filter(
    ({ artifact }) => artifact.compilationMode === 'atomic'
  ).length;

  return {
    generation,
    css: rendered.css,
    sourceMap: rendered.sourceMap,
    manifest: {
      modules: sortedContributions.map(({ artifact }) => artifact.scopeSchema.moduleId),
      moduleDetails: sortedContributions.map(({ artifact }) => ({
        id: artifact.scopeSchema.moduleId,
        compilationMode: artifact.compilationMode,
        fallbackReasons: artifact.fallbackReasons
      })),
      resources: orderedResources.map(({ resource, sources, origins }) => ({
        kind: resource.kind,
        name: resource.name,
        sources: [...sources].sort(),
        origins: manifestOrigins(origins)
      })),
      preservedRules: orderedGlobalBlocks.map(({ moduleId, source }) => ({
        moduleId,
        range: { start: source.start, end: source.end }
      })),
      rules: orderedRules.map(
        ({ rule: { kind, className, selector, identity }, sources, origins }) => ({
          kind,
          className,
          selector,
          property: identity.property,
          value: renderAssetValue(identity, resolve),
          ...(identity.fallbackValues
            ? {
                fallbackValues: identity.fallbackValues.map((val) =>
                  renderAssetValue(val, resolve)
                )
              }
            : {}),
          important: identity.important,
          sources: [...sources].sort(),
          origins: manifestOrigins(origins)
        })
      )
    },
    report: {
      modules: modules.size,
      rules: orderedRules.length,
      resources: orderedResources.length,
      atomicModules,
      preservedModules: modules.size - atomicModules,
      atomicCoverage: modules.size === 0 ? 1 : atomicModules / modules.size
    }
  };
}

function renderRule(rule: PlannedDeclaration, resolve: AssetUrlResolver): string {
  const { property, important } = rule.identity;
  const value = renderAssetValue(rule.identity, resolve);
  const declarations = rule.physicalDeclarations ?? [{ property, value, important }];
  return renderWrappedCss(
    [
      `${rule.selector} {`,
      ...declarations.map(
        (declaration) =>
          `  ${declaration.property}: ${renderAssetValue(declaration, resolve)}${declaration.important ? ' !important' : ''};`
      ),
      '}'
    ],
    rule.wrappers ?? [],
    rule.layer
  );
}

/** Single deterministic identity key for cross-module atomic rule deduplication. */
function canonicalRuleDedupKey(rule: PlannedDeclaration): string {
  const id = rule.identity;
  const fallbacks =
    id.fallbackValues
      ?.map((f) => `${f.property ?? ''}\x1d${f.value}\x1d${f.assetValue ? '1' : '0'}`)
      .join('\x1e') ?? '';
  const baseWrite = `${id.property}\x1f${id.value}\x1f${id.assetValue ? '1' : '0'}\x1f${fallbacks}\x1f${id.important ? '1' : '0'}\x1f${id.atomRank ?? ''}\x1f${id.orderSlot ?? ''}`;

  if ('subjectPath' in id) {
    return `obs\x1f${id.moduleId}\x1f${id.layer ?? ''}\x1f${id.condition ?? ''}\x1f${id.subjectPath.join('/')}\x1f${rule.selector}\x1f${baseWrite}`;
  }
  if ('relations' in id) {
    return [
      'ctx',
      id.moduleId,
      id.layer ?? '',
      id.condition ?? '',
      id.relations.join('/'),
      id.sourceState ?? '',
      id.sourceAttribute ?? '',
      id.targetSuffix ?? '',
      id.witnessKey ?? '',
      id.sourcePath.join('/'),
      id.targetPath.join('/'),
      (id.authoredPath ?? []).join('/'),
      baseWrite
    ].join('\x1f');
  }
  const own = id.ownership
    ? `${id.ownership.moduleId}:${id.ownership.path.join('/')}:${id.ownership.specificity}`
    : '';
  return [
    'pure',
    id.layer ?? '',
    id.condition,
    id.state,
    (id.stateMarkers ?? []).join('/'),
    id.pseudoElement ?? '',
    own,
    baseWrite
  ].join('\x1f');
}
