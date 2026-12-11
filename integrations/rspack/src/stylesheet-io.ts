import type { ReplaceStylesheetInput } from '@gss-l/compiler';
import { readBundlerStylesheetInput, stylesheetAssetUrl } from '@gss-l/integration-preparation';
import type { Compilation, Compiler } from '@rspack/core';

export { stylesheetAssetUrl };

/** Resolve relative URLs before moving declarations into the aggregate CSS's directory. */
export function readStylesheetInput(
  compiler: Compiler,
  compilation: Compilation,
  id: string
): Promise<Omit<ReplaceStylesheetInput, 'id'>> {
  return readBundlerStylesheetInput(compiler as never, compilation, id);
}
