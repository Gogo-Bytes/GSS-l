import { renderWrappedCss } from './render-wrapped-css.js';
import { parseCss } from '../infrastructure/parse-css.js';
import { compareCodeUnits } from '../domain/compare-code-units.js';
import { assetOccurrences, serializeIdentifier, serializeString } from '../domain/css-syntax.js';
import { readDeclaration } from '../infrastructure/postcss-declaration.js';
import type { GssDiagnostic } from '../public-types.js';
import type { ModuleContribution } from './module-contribution.js';
import type { CompatibilityTransformer } from './compatibility-transformer.js';
import type {
  ParsedDeclaration,
  ParsedFontFaceResource,
  ParsedGlobalResource,
  ParsedKeyframesRegistration,
  ParsedPropertyRegistration,
  SourceSpan
} from '../domain/parsed-stylesheet.js';
import { customIdentifierKey, propertySpelling } from '../domain/declaration-name.js';
import { bindCssAssets, type AssetBindings, type AssetUrlResolver } from './asset-values.js';

// Resource planning preserves authored origins and asset identity; the session
// still checks conflicts before committing a contribution.
export type PlannedResource = {
  kind: 'property' | 'keyframes' | 'font-face';
  layer?: string | null;
  name: string;
  conditions?: ParsedKeyframesRegistration['conditions'];
  conflictKey?: string;
  identity: string;
  css: string;
  renderCss?: (resolve: AssetUrlResolver) => string;
  source: SourceSpan;
  descriptorOffsets?: ReadonlyMap<string, number>;
  frameOffsets?: ReadonlyMap<
    string,
    { offset: number; descriptorOffsets: ReadonlyMap<string, number> }
  >;
};

export function planResource(
  resource: ParsedGlobalResource,
  moduleId: string,
  bindings: AssetBindings,
  compatibility?: CompatibilityTransformer
): PlannedResource | undefined {
  const planned =
    resource.kind === 'keyframes'
      ? planKeyframes(resource, moduleId, bindings, compatibility)
      : physicalResource(
          resource.kind === 'property'
            ? planPropertyRegistration(resource)
            : planFontFaceResource(resource),
          bindings,
          compatibility
        );
  if (!planned) {
    return undefined;
  }
  const descriptorOffsets =
    resource.kind === 'keyframes'
      ? undefined
      : new Map(
          resource.declarations
            .filter(
              (declaration) =>
                resource.declarations.filter((other) => other.property === declaration.property)
                  .length === 1
            )
            .map((declaration) => [declaration.property, declaration.source.start] as const)
        );
  const frameOffsets =
    resource.kind !== 'keyframes'
      ? undefined
      : new Map(
          resource.frames
            .filter(
              (frame) =>
                resource.frames.filter((other) => other.selector === frame.selector).length === 1
            )
            .map(
              (frame) =>
                [
                  frame.selector,
                  {
                    offset: frame.source.start,
                    descriptorOffsets: uniqueFrameOffsets(frame.declarations, !!compatibility)
                  }
                ] as const
            )
        );
  // URL binding keys on physical CSS. The surrounding anonymous layer is
  // assembled later and is therefore absent from that CSS.
  const owner = planned.layer?.includes('#') ? [moduleId, planned.layer] : moduleId;
  const identity =
    resource.kind === 'keyframes' && planned.renderCss
      ? `${planned.identity}\0${JSON.stringify(owner)}`
      : planned.identity;
  return {
    ...planned,
    identity,
    source: resource.source,
    ...(descriptorOffsets ? { descriptorOffsets } : {}),
    ...(frameOffsets ? { frameOffsets } : {})
  };
}

type ResourceContent = Omit<PlannedResource, 'source'>;

function physicalResource(
  base: ResourceContent,
  bindings: AssetBindings,
  compatibility?: CompatibilityTransformer
): ResourceContent {
  const physical = compatibility?.expandResource(base.css, base.kind);
  const css = physical && resourceAssetsPreserved(base.css, physical) ? physical : base.css;
  const { assetIdentity, renderCss } = bindCssAssets(css, bindings);
  return {
    ...base,
    css,
    ...(assetIdentity && renderCss && { identity: assetIdentity, renderCss })
  };
}

/** Preserve established spelling groups (including hex digit case) unless folding changed the variable itself. */
function comparedFrameWrite(d: ParsedDeclaration): string {
  if (d.authoredProperty === undefined) {
    return d.property;
  }
  const key = customIdentifierKey(d.authoredProperty);
  return key === customIdentifierKey(d.property) ? d.property : key;
}

function uniqueFrameOffsets(declarations: readonly ParsedDeclaration[], transformed: boolean) {
  const offsets = new Map<string, number>(),
    repeated = new Set<string>();
  for (const d of declarations) {
    const spelling = propertySpelling(d);
    const key = transformed ? customIdentifierKey(spelling) : spelling;
    if (offsets.has(key)) {
      repeated.add(key);
    }
    offsets.set(key, d.source.start);
  }
  for (const key of repeated) {
    offsets.delete(key);
  }
  return offsets;
}

function planPropertyRegistration(
  resource: ParsedPropertyRegistration
): Omit<PlannedResource, 'source'> {
  const declarations = resource.declarations
    .map(({ property, value }) => `  ${property}: ${value};`)
    .join('\n');
  return {
    kind: resource.kind,
    name: resource.name,
    conflictKey: `property:${resource.name}`,
    identity: JSON.stringify([
      resource.kind,
      resource.name,
      resource.declarations.map(({ property, value }) => [property, value])
    ]),
    css: `@property ${resource.name} {\n${declarations}\n}`
  };
}

function planFontFaceResource(resource: ParsedFontFaceResource): Omit<PlannedResource, 'source'> {
  const descriptors = new Map(
    resource.declarations.map(({ property, value }) => [property, value])
  );
  const signature = [
    descriptors.get('font-family') ?? '',
    descriptors.get('font-style') ?? 'normal',
    descriptors.get('font-weight') ?? 'normal',
    descriptors.get('font-stretch') ?? 'normal',
    descriptors.get('unicode-range') ?? 'all'
  ].join('|');
  const declarations = resource.declarations
    .map(({ property, value }) => `  ${property}: ${value};`)
    .join('\n');
  return {
    kind: resource.kind,
    name: signature,
    conflictKey: `font-face:${signature}`,
    identity: JSON.stringify([
      resource.kind,
      resource.declarations.map(({ property, value }) => [property, value])
    ]),
    css: `@font-face {\n${declarations}\n}`
  };
}

function planKeyframes(
  resource: ParsedKeyframesRegistration,
  moduleId: string,
  bindings: AssetBindings,
  compatibility?: CompatibilityTransformer
): ResourceContent | undefined {
  const view = (name: (d: ParsedDeclaration) => string) =>
    keyframesContent(resource, moduleId, name);
  const output = physicalResource(view(propertySpelling), bindings, compatibility);
  if (
    !output ||
    !resource.frames.some((frame) =>
      frame.declarations.some((d) => d.authoredProperty !== undefined)
    )
  ) {
    return output;
  }

  // Keep the host's existing asset-loss guard and equality (including when URLs have no binding).
  const admission = physicalResource(
    view((d) => d.property),
    bindings,
    compatibility
  )?.identity;
  // Bound URLs use the host's checked physical writes; otherwise compare within the old spelling group.
  const writes =
    output.renderCss && compatibility
      ? output.identity
      : physicalResource(view(comparedFrameWrite), bindings)?.identity;
  if (admission === undefined || writes === undefined) {
    return undefined;
  }
  // The admission key is a complete JSON document; the suffix refines equality without reordering other resources.
  return { ...output, identity: admission === writes ? admission : `${admission}\0${writes}` };
}

function keyframesContent(
  resource: ParsedKeyframesRegistration,
  moduleId: string,
  nameFor: (d: ParsedDeclaration) => string
): ResourceContent {
  const css = renderWrappedCss(
    [
      `@keyframes ${resource.name} {`,
      ...resource.frames.flatMap((frame) => [
        `  ${frame.selector} {`,
        ...frame.declarations.map((d) => `    ${nameFor(d)}: ${d.value};`),
        '  }'
      ]),
      '}'
    ],
    resource.conditions,
    resource.layer
  );
  return {
    kind: resource.kind,
    layer: resource.layer,
    conditions: resource.conditions,
    name: resource.name,
    identity: JSON.stringify([
      resource.kind,
      moduleId,
      resource.name,
      resource.layer,
      resource.conditions,
      resource.frames.map(({ selector, declarations }) => ({
        selector,
        declarations: declarations.map((d) => ({
          property: nameFor(d),
          value: d.value,
          important: d.important
        }))
      }))
    ]),
    css
  };
}

function resourceAssetsPreserved(authored: string, physical: string): boolean {
  const urls = (css: string) => {
    const found = new Set<string>();
    parseCss(css).walkDecls((declaration) => {
      for (const { url } of assetOccurrences(readDeclaration(declaration, 'physical').value)) {
        found.add(url);
      }
    });
    return found;
  };
  const original = urls(authored);
  const transformed = urls(physical);
  return original.size === transformed.size && [...original].every((url) => transformed.has(url));
}

export function findConflictingResource(
  modules: ReadonlyMap<string, ModuleContribution>,
  incoming: ModuleContribution
): Pick<GssDiagnostic, 'message' | 'range' | 'suggestion'> | undefined {
  const { id, scopeSchema } = incoming.artifact;
  for (const [key, { kind, name, exclusive, source }] of incoming.registrations) {
    let other: string | undefined;
    for (const [ownerId, owner] of modules) {
      if (ownerId === id) {
        continue;
      }
      const previous = owner.registrations.get(key);
      if (!previous || (!exclusive && !previous.exclusive)) {
        continue;
      }
      const moduleId = owner.artifact.scopeSchema.moduleId;
      if (other === undefined || compareCodeUnits(moduleId, other) < 0) {
        other = moduleId;
      }
    }
    if (other === undefined) {
      continue;
    }
    const range = { start: source.start, end: source.end };
    if (kind === 'font-face') {
      const family = serializeString(name);
      return {
        range,
        message: `@font-face family ${family} is defined in both ${scopeSchema.moduleId} and ${other}. Keep all faces in one module or rename one family.`,
        suggestion: 'Reference the shared family with font-family or font instead of redefining it.'
      };
    }
    if (kind === 'keyframes') {
      return {
        range,
        message: `@keyframes ${serializeString(name)} is defined in both ${scopeSchema.moduleId} and ${other}. Keep its definitions in one module or rename one animation.`,
        suggestion:
          'Reference the shared animation with animation or animation-name instead of redefining it.'
      };
    }
    const property = serializeIdentifier(name);
    return {
      range,
      message: `@property ${property} is registered in both ${scopeSchema.moduleId} and ${other}. Keep its conditional and base registrations in one module.`,
      suggestion: `For component-specific values, assign ${property} on a selector instead of registering it again.`
    };
  }
  const name = incompatibleRegistration(modules, id, incoming.resources);
  if (name) {
    return {
      message: `Global resource ${name} has incompatible registrations.`,
      suggestion: 'Keep one project-wide registration with identical descriptors.'
    };
  }
  return undefined;
}

function incompatibleRegistration(
  modules: ReadonlyMap<string, ModuleContribution>,
  replacingId: string,
  incoming: readonly PlannedResource[]
): string | undefined {
  const incomingByName = new Map<string, string>();
  for (const resource of incoming) {
    if (!resource.conflictKey) {
      continue;
    }
    const previous = incomingByName.get(resource.conflictKey);
    if (previous && previous !== resource.identity) {
      return resource.name;
    }
    incomingByName.set(resource.conflictKey, resource.identity);
    // A font's descriptor signature is local. Only the effective family crosses modules.
    if (resource.kind === 'font-face') {
      continue;
    }
    for (const [moduleId, contribution] of modules) {
      if (moduleId === replacingId) {
        continue;
      }
      const conflict = contribution.resources.find(
        (registered) =>
          registered.conflictKey === resource.conflictKey &&
          registered.identity !== resource.identity
      );
      if (conflict) {
        return resource.name;
      }
    }
  }
  return undefined;
}
