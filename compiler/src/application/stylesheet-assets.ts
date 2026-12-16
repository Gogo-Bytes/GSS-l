import { assetOccurrences } from '../domain/css-syntax.js';
import type { CssParserPort, ParsedStylesheet } from './css-parser-port.js';
import type { GssDiagnostic, ReplaceStylesheetInput } from '../public-types.js';

export function discoverAssets(
  input: Pick<ReplaceStylesheetInput, 'id' | 'source'>,
  cssParser: CssParserPort
): {
  urls: readonly string[];
  diagnostics: readonly GssDiagnostic[];
} {
  const parsed = cssParser.parseStylesheet(input.id, input.source);
  return { urls: collectAssetDependencies(parsed), diagnostics: parsed.diagnostics };
}

export function collectAssetDependencies(parsed: ParsedStylesheet): readonly string[] {
  const values = [
    ...parsed.rules.flatMap((rule) => rule.declarations.map(({ value }) => value)),
    ...(parsed.globalRules ?? []).flatMap((rule) => rule.declarations.map(({ value }) => value)),
    ...(parsed.rawAtRules ?? []).filter((rule) => !rule.importReference).map(({ css }) => css),
    ...parsed.resources.flatMap((resource) =>
      resource.kind === 'keyframes'
        ? resource.frames.flatMap((frame) => frame.declarations.map(({ value }) => value))
        : resource.declarations.map(({ value }) => value)
    )
  ];
  const imports = (parsed.rawAtRules ?? []).flatMap((rule) =>
    rule.importReference ? [rule.importReference.url] : []
  );
  return [
    ...new Set([
      ...imports,
      ...values.flatMap((value) => assetOccurrences(value).map(({ url }) => url))
    ])
  ];
}
