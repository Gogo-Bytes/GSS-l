import { assetOccurrences } from '../domain/css-syntax.js';
import { atomicCustomPropertyGroups } from '../domain/custom-property-names.js';
import type {
  ParsedDeclaration,
  ParsedGlobalStyleRule,
  ParsedStyleRule,
  SourceSpan
} from '../domain/parsed-stylesheet.js';
import type { PureDeclarationIdentity } from '../domain/readable-name.js';
import { declarationSequence } from '../domain/validate-declarations.js';
import {
  identifyAssetValue,
  identifyDeclaration,
  type AssetBindings
} from './asset-values.js';
import type {
  CompatibilityTransformer,
  PhysicalDeclaration
} from './compatibility-transformer.js';

type DeclarationIdentity = Pick<
  PureDeclarationIdentity,
  'property' | 'value' | 'assetValue' | 'fallbackValues' | 'important'
>;

function declarationKey({
  property,
  value,
  assetValue,
  fallbackValues,
  important
}: DeclarationIdentity): string {
  const fb =
    fallbackValues
      ?.map((f) => `${f.property ?? ''}:${f.value}:${f.assetValue ? '1' : '0'}`)
      .join('\x1e') ?? '';
  return `${property}\x1f${fb}\x1f${value}\x1f${assetValue ? '1' : '0'}\x1f${important ? '1' : '0'}`;
}

/**
 * Expand compatibility target declarations directly into atomic rule `physicalDeclarations`.
 * If LightningCSS cannot downlevel a complex construct (e.g. `:dir()` rule splitting),
 * gracefully retain the authored declaration rather than rejecting compilation!
 */
export function analyzeCompatibility(
  rules: readonly (ParsedStyleRule | ParsedGlobalStyleRule)[],
  bindings: AssetBindings,
  compatibility?: CompatibilityTransformer
) {
  const keyFor = (d: ParsedDeclaration) => declarationKey(identifyDeclaration(d, bindings));
  const groups = rules.flatMap((rule) =>
    rule.declarations.map((declaration) => ({
      declaration,
      alternatives: declarationSequence(declaration).map((authored) => {
        const expanded = compatibility ? compatibility.expand(authored) : [authored];
        const valid =
          expanded !== undefined &&
          expanded.length > 0 &&
          physicalAssetsPreserved(authored.value, expanded) &&
          expanded.every((entry) => entry.important === authored.important);
        return {
          authored,
          physical: valid ? expanded : [authored]
        };
      })
    }))
  );

  const physicalByDeclaration = new Map<string, readonly PhysicalDeclaration[]>();
  const offsets = new Map<SourceSpan, readonly number[]>();

  for (const { declaration, alternatives } of groups) {
    const physical = alternatives.flatMap(({ physical }) => physical);
    physicalByDeclaration.set(
      keyFor(declaration),
      physical.map((entry) => ({ ...entry, ...identifyAssetValue(entry.value, bindings) }))
    );
    offsets.set(
      declaration.source,
      alternatives.flatMap(({ authored, physical }) => physical.map(() => authored.source.start))
    );
  }

  return {
    atomicDeclarationFor(authoredRules: readonly ParsedStyleRule[]) {
      const { groups: customGroups, emitted } = atomicCustomPropertyGroups(authoredRules);
      for (const [group, members] of customGroups) {
        physicalByDeclaration.set(
          keyFor(group),
          members.flatMap((d) => physicalByDeclaration.get(keyFor(d))!)
        );
        offsets.set(
          group.source,
          members.flatMap((d) => offsets.get(d.source)!)
        );
      }
      return (d: ParsedDeclaration) => {
        const output = emitted(d);
        return output && identifyDeclaration(output, bindings);
      };
    },
    getPhysicalDeclarations: (identity: DeclarationIdentity) =>
      physicalByDeclaration.get(declarationKey(identity)),
    getDeclarationOffsets: (source: SourceSpan) => offsets.get(source)
  };
}

function physicalAssetsPreserved(
  authored: string,
  physical: readonly PhysicalDeclaration[]
): boolean {
  const original = new Set(assetOccurrences(authored).map(({ url }) => url));
  const transformed = new Set(
    physical.flatMap(({ value }) => assetOccurrences(value).map(({ url }) => url))
  );
  return original.size === transformed.size && [...original].every((url) => transformed.has(url));
}
