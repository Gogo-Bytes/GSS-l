import {
  installBundlerPublication,
  type ProcessingDependencies
} from '@gss-l/integration-preparation';
import type { Compilation, Compiler } from '@rspack/core';

export type { ProcessingDependencies };

/** Internal host lifecycle. Candidate preparation is not publication, even when CSS processing passed. */
export function installPublication(compiler: Compiler) {
  return installBundlerPublication<Compilation>(compiler, () => {
    new compiler.rspack.NoEmitOnErrorsPlugin().apply(compiler);
  });
}
