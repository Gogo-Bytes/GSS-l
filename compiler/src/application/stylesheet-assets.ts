import { assetOccurrences } from '../domain/css-syntax.js';
import type { CssParserPort, ParsedStylesheet } from './css-parser-port.js';
import type {
  GssAssetDependency,
  GssAssetDiscovery,
  GssDiagnostic,
  ReplaceStylesheetInput
} from '../public-types.js';

export function discoverAssets(
  input: Pick<ReplaceStylesheetInput, 'id' | 'source'>,
  cssParser: CssParserPort
): GssAssetDiscovery {
  const parsed = cssParser.parseStylesheet(input.id, input.source);
  return {
    dependencies: collectAssetDependencies(parsed).dependencies,
    diagnostics: parsed.diagnostics
  };
}

function collectAssetDependencies(parsed: ParsedStylesheet) {
  const values = [
    ...parsed.rules.flatMap((rule) => rule.declarations.map(({ value }) => value)),
    ...(parsed.globalRules ?? []).flatMap((rule) => rule.declarations.map(({ value }) => value)),
    ...(parsed.rawAtRules ?? []).filter((rule) => !rule.importRule).map(({ css }) => css),
    ...parsed.resources.flatMap((resource) =>
      resource.kind === 'keyframes'
        ? resource.frames.flatMap((frame) => frame.declarations.map(({ value }) => value))
        : resource.declarations.map(({ value }) => value)
    )
  ];
  const imports = (parsed.rawAtRules ?? []).flatMap((rule) =>
    rule.importRule?.reference ? [rule.importRule.reference.url] : []
  );
  const assets = values.flatMap((value) => assetOccurrences(value).map(({ url }) => url));
  const discovered = { import: new Set(imports), asset: new Set(assets) };
  const dependencies: GssAssetDependency[] = [
    ...Array.from(discovered.import, (url) => ({ kind: 'import' as const, url })),
    ...Array.from(discovered.asset, (url) => ({ kind: 'asset' as const, url }))
  ];
  return { dependencies, discovered };
}

export function bindAssetReferences(
  input: ReplaceStylesheetInput,
  parsed: ParsedStylesheet
):
  | {
      dependencies: GssAssetDependency[];
      bindings: Map<string, string>;
      importBindings: Map<string, string>;
    }
  | { diagnostics: readonly GssDiagnostic[] } {
  const { dependencies, discovered } = collectAssetDependencies(parsed);
  const byKind = { import: new Map<string, string>(), asset: new Map<string, string>() };
  for (const { kind, url, identity } of input.assetReferences ?? []) {
    if (
      (kind !== 'asset' && kind !== 'import') ||
      !url ||
      !discovered[kind].has(url) ||
      typeof identity !== 'string' ||
      !identity ||
      (byKind[kind].has(url) && byKind[kind].get(url) !== identity)
    ) {
      return {
        diagnostics: [
          {
            code: 'GSS1501',
            severity: 'error',
            phase: 'validate',
            id: input.id,
            message: `Invalid or conflicting Asset reference for ${url} (kind: ${kind}).`,
            reason: 'invalid-asset-reference',
            suggestion: 'Bind each discovered (kind, url) pair to one non-empty logical identity.'
          }
        ]
      };
    }
    byKind[kind].set(url, identity);
  }
  return { dependencies, bindings: byKind.asset, importBindings: byKind.import };
}
