import { renderWrappedCss } from './render-wrapped-css.js';
import postcss from 'postcss';
import { tokenize, tokenTypes } from 'css-tree/tokenizer';
import { ident, string as cssString } from 'css-tree/utils';
import type { CompatibilityTransformer } from './compatibility-transformer.js';
import type { ParsedDeclaration, ParsedFontFaceResource, ParsedGlobalResource, ParsedKeyframesRegistration, ParsedPropertyRegistration, ParsedStyleRule, SourceSpan } from '../domain/parsed-stylesheet.js';
import { customIdentifierKey, propertySpelling } from '../domain/declaration-name.js';
import { bindCssAssets, type AssetBindings, type AssetUrlResolver } from './asset-values.js';
import { assetOccurrences } from './stylesheet-assets.js';
import type { NameAllocatorPort } from './name-allocator.js';

// Resource planning preserves authored origins and asset identity; the session
// still checks conflicts before committing a contribution.
export type PlannedResource = {
  kind: 'property' | 'keyframes' | 'font-face';
  name: string;
  conflictKey?: string;
  identity: string;
  css: string;
  renderCss?: (resolve: AssetUrlResolver) => string;
  source: SourceSpan;
  descriptorOffsets?: ReadonlyMap<string, number>;
  frameOffsets?: ReadonlyMap<string, { offset: number; descriptorOffsets: ReadonlyMap<string, number> }>;
};

// CSS animation shorthand consumes component keywords before a possible animation-name;
// Level 2 also admits dashed timeline identifiers. We do not parse that grammar for
// the MVP: reject local-name collisions rather than changing a native component
// token into a generated keyframe name.
const animationComponentKeywords = new Set([
  'ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end',
  'auto', 'infinite', 'normal', 'reverse', 'alternate', 'alternate-reverse',
  'none', 'forwards', 'backwards', 'both', 'running', 'paused'
]);

function rewriteAnimationValue(
  declaration: ParsedDeclaration, keyframeNames: ReadonlyMap<string, string>, reserveExternalName?: (name: string) => void
): ParsedDeclaration | undefined {
  const { property, value } = declaration;
  if (property !== 'animation-name' && property !== 'animation') return declaration;
  let depth = 0;
  let offset = 0;
  let output = '';
  let ambiguous = false;
  tokenize(value, (type, start, end) => {
    if (type === tokenTypes.Function || type === tokenTypes.LeftParenthesis) depth++;
    else if (type === tokenTypes.RightParenthesis) depth--;
    else if (depth === 0 && (type === tokenTypes.Ident || type === tokenTypes.String)) {
      const raw = value.slice(start, end);
      const quoted = type === tokenTypes.String;
      const name = quoted ? cssString.decode(raw) : ident.decode(raw);
      const generated = keyframeNames.get(name);
      if (!generated) { reserveExternalName?.(name); return; }
      if (!quoted && property === 'animation' &&
          (animationComponentKeywords.has(name.toLowerCase()) || name.startsWith('--'))) {
        ambiguous = true;
        return;
      }
      output += value.slice(offset, start) + (quoted ? cssString.encode(generated, raw[0] === "'") : ident.encode(generated));
      offset = end;
    }
  });
  if (ambiguous) return undefined;
  return offset ? { ...declaration, value: output + value.slice(offset) } : declaration;
}

export function rewriteKeyframeReferences(
  rules: readonly ParsedStyleRule[], keyframeNames: ReadonlyMap<string, string>, reserveExternalName?: (name: string) => void
): { rules: readonly ParsedStyleRule[] } | { ambiguous: ParsedDeclaration } {
  if (!keyframeNames.size && !reserveExternalName) return { rules };
  const rewritten: ParsedStyleRule[] = [];
  for (const rule of rules) {
    const declarations: ParsedDeclaration[] = [];
    for (const declaration of rule.declarations) {
      const result = rewriteAnimationValue(declaration, keyframeNames, reserveExternalName);
      if (!result) return { ambiguous: declaration };
      declarations.push(result);
    }
    rewritten.push({ ...rule, declarations });
  }
  return { rules: rewritten };
}

export function planResource(
  resource: ParsedGlobalResource,
  moduleId: string,
  bindings: AssetBindings,
  nameAllocator: NameAllocatorPort,
  compatibility?: CompatibilityTransformer
): PlannedResource | undefined {
  const planned = resource.kind === 'keyframes'
    ? planKeyframes(resource, moduleId, nameAllocator.createKeyframesName(moduleId, resource.name), bindings, compatibility)
    : physicalResource(resource.kind === 'property' ? planPropertyRegistration(resource) : planFontFaceResource(resource), bindings, compatibility);
  if (!planned) return undefined;
  const descriptorOffsets = resource.kind === 'keyframes' ? undefined : new Map(
    resource.declarations.filter((declaration) => resource.declarations.filter((other) =>
      other.property === declaration.property).length === 1).map((declaration) =>
      [declaration.property, declaration.source.start] as const)
  );
  const frameOffsets = resource.kind !== 'keyframes' ? undefined : new Map(
    resource.frames.filter((frame) => resource.frames.filter((other) =>
      other.selector === frame.selector).length === 1).map((frame) => [frame.selector, {
      offset: frame.source.start,
      descriptorOffsets: uniqueFrameOffsets(frame.declarations, !!compatibility)
    }] as const)
  );
  return { ...planned, source: resource.source, ...(descriptorOffsets ? { descriptorOffsets } : {}),
    ...(frameOffsets ? { frameOffsets } : {}) };
}

type ResourceContent = Omit<PlannedResource, 'source'>;

function physicalResource(base: ResourceContent, bindings: AssetBindings, compatibility?: CompatibilityTransformer,
  exactCustomValues?: ReadonlySet<string>): ResourceContent | undefined {
  const physical = compatibility?.expandResource(base.css, base.kind);
  if (compatibility && (!physical || !resourceAssetsPreserved(base.css, physical))) return undefined;
  const css = physical ?? base.css;
  const { assetIdentity, renderCss } = bindCssAssets(css, bindings, exactCustomValues);
  return { ...base, css, ...(assetIdentity && renderCss && { identity: assetIdentity, renderCss }) };
}

/** Preserve established spelling groups (including hex digit case) unless folding changed the variable itself. */
function comparedFrameWrite(d: ParsedDeclaration): string {
  if (d.authoredProperty === undefined) return d.property;
  const key = customIdentifierKey(d.authoredProperty);
  return key === customIdentifierKey(d.property) ? d.property : key;
}

function uniqueFrameOffsets(declarations: readonly ParsedDeclaration[], transformed: boolean) {
  const offsets = new Map<string, number>(), repeated = new Set<string>();
  for (const d of declarations) {
    const spelling = propertySpelling(d);
    const key = transformed ? customIdentifierKey(spelling) : spelling;
    if (offsets.has(key)) repeated.add(key);
    offsets.set(key, d.source.start);
  }
  for (const key of repeated) offsets.delete(key);
  return offsets;
}

function planPropertyRegistration(resource: ParsedPropertyRegistration): Omit<PlannedResource, 'source'> {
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
  const descriptors = new Map(resource.declarations.map(({ property, value }) => [property, value]));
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

function planKeyframes(resource: ParsedKeyframesRegistration, moduleId: string, generatedName: string,
  bindings: AssetBindings, compatibility?: CompatibilityTransformer): ResourceContent | undefined {
  const names = new Set(resource.frames.flatMap(f => f.declarations.flatMap(d =>
    d.authoredProperty === undefined ? [] : [customIdentifierKey(d.authoredProperty)])));
  const view = (name: (d: ParsedDeclaration) => string) => keyframesContent(resource, moduleId, generatedName, name);
  const output = physicalResource(view(propertySpelling), bindings, compatibility, names);
  if (!output || !names.size) return output;

  // Keep the host's existing asset-loss guard and equality (including when URLs have no binding).
  const admission = physicalResource(view(d => d.property), bindings, compatibility)?.identity;
  // Bound URLs use the host's checked physical writes; otherwise compare within the old spelling group.
  const writes = output.renderCss && compatibility ? output.identity
    : physicalResource(view(comparedFrameWrite), bindings, undefined, names)?.identity;
  if (admission === undefined || writes === undefined) return undefined;
  // The admission key is a complete JSON document; the suffix refines equality without reordering other resources.
  return { ...output, identity: admission === writes ? admission : `${admission}\0${writes}` };
}

function keyframesContent(resource: ParsedKeyframesRegistration, moduleId: string, generatedName: string,
  nameFor: (d: ParsedDeclaration) => string): ResourceContent {
  const css = renderWrappedCss([
    `@keyframes ${generatedName} {`,
    ...resource.frames.flatMap(frame => [
      `  ${frame.selector} {`,
      ...frame.declarations.map(d => `    ${nameFor(d)}: ${d.value};`),
      '  }'
    ]),
    '}'
  ], resource.conditions, resource.layer);
  return {
    kind: resource.kind,
    name: generatedName,
    identity: JSON.stringify([
      resource.kind,
      moduleId,
      resource.name,
      resource.layer,
      resource.conditions,
      resource.frames.map(({ selector, declarations }) => ({
        selector,
        declarations: declarations.map(d => ({ property: nameFor(d), value: d.value, important: d.important }))
      }))
    ]),
    css
  };
}

function resourceAssetsPreserved(authored: string, physical: string): boolean {
  const urls = (css: string) => {
    const found = new Set<string>();
    postcss.parse(css).walkDecls((declaration) => {
      for (const { url } of assetOccurrences(declaration.value)) found.add(url);
    });
    return found;
  };
  const original = urls(authored);
  const transformed = urls(physical);
  return original.size === transformed.size && [...original].every((url) => transformed.has(url));
}

export function findConflictingResource(
  modules: ReadonlyMap<string, { readonly resources: readonly PlannedResource[] }>,
  replacingId: string,
  incoming: readonly PlannedResource[]
): string | undefined {
  const incomingByName = new Map<string, string>();
  for (const resource of incoming) {
    if (!resource.conflictKey) continue;
    const previous = incomingByName.get(resource.conflictKey);
    if (previous && previous !== resource.identity) return resource.name;
    incomingByName.set(resource.conflictKey, resource.identity);
    for (const [moduleId, contribution] of modules) {
      if (moduleId === replacingId) continue;
      const conflict = contribution.resources.find((registered) =>
        registered.conflictKey === resource.conflictKey &&
        registered.identity !== resource.identity
      );
      if (conflict) return resource.name;
    }
  }
  return undefined;
}
