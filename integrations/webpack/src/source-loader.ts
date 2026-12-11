import type { GssSourceAdapter } from '@gss-l/compiler';
import {
  createBundlerSourcePreparation,
  SourceDiagnosticError,
  type BundlerSourcePreparationOptions,
  type PreparedStylesheet
} from '@gss-l/integration-preparation';
import type { LoaderContext, LoaderDefinition } from 'webpack';

export { SourceDiagnosticError };

/** Installed on the native loader context for this compilation, never shared across builds. */
export type GssLoaderContext = LoaderContext<object> & {
  gssPrepareSource?: ReturnType<typeof createSourceLoaderPreparation>;
};

export function createSourceLoaderPreparation(
  adapter: GssSourceAdapter,
  prepare: (id: string) => Promise<PreparedStylesheet>,
  options?: BundlerSourcePreparationOptions
) {
  return createBundlerSourcePreparation(adapter, prepare, options);
}

const sourceLoader: LoaderDefinition<object, GssLoaderContext> = function (source, map, data) {
  const done = this.async();
  if (!this.gssPrepareSource) {
    done(new Error('GSS source loader requires its compilation preparation hook.'));
    return;
  }
  this.gssPrepareSource(this, source).then(
    (result) =>
      result
        ? done(
            null,
            result.code,
            'map' in result && result.map ? JSON.stringify(result.map) : undefined,
            data
          )
        : done(null, source, map, data),
    (error) => done(error instanceof Error ? error : new Error(String(error)))
  );
};
export default sourceLoader;
