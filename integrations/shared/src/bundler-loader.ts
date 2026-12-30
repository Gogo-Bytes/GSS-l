import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import type {
  GssSourceAdapter,
  ReplaceStylesheetInput,
  SourceAdapterDiagnostic
} from '@gss-l/compiler';
import { hoistImportHeaderLayers } from '@gss-l/compiler/internal/external-css';
import { formatDiagnosticMessages } from './diagnostic-message.js';
import {
  prepareSource,
  StylesheetPreparationError,
  type PreparedStylesheet
} from './source-preparation.js';

export class SourceDiagnosticError extends Error {
  constructor(
    readonly diagnostics: readonly SourceAdapterDiagnostic[],
    input?: Readonly<ReplaceStylesheetInput>
  ) {
    super(formatDiagnosticMessages(diagnostics, input));
    this.name = 'GssSourceDiagnosticError';
  }
}

export type BundlerLoaderLike = {
  readonly resourcePath: string;
  readonly context?: string | null;
  addDependency(file: string): void;
  emitWarning(warning: Error): void;
  getLogger(name: string): { info(message: string): void };
  resolve(
    context: string,
    request: string,
    callback: (error: Error | null, result?: string | false) => void
  ): void;
};

export type BundlerSourcePreparationOptions = {
  /** Emit zero-byte runtime JS (`export default {};\n`) for `.gss` modules in production builds. */
  zeroRuntime?: boolean;
};

export function createBundlerSourcePreparation(
  adapter: GssSourceAdapter,
  prepare: (id: string) => Promise<PreparedStylesheet>,
  options: BundlerSourcePreparationOptions = {}
) {
  const zeroRuntime = options.zeroRuntime ?? false;
  return async (loader: BundlerLoaderLike, source: string) => {
    const report = (
      diagnostics: readonly SourceAdapterDiagnostic[],
      input?: Readonly<ReplaceStylesheetInput>
    ) => {
      for (const diagnostic of diagnostics) {
        if (diagnostic.severity === 'warning') {
          loader.emitWarning(new SourceDiagnosticError([diagnostic], input));
        } else if (diagnostic.severity === 'info') {
          loader.getLogger('gss').info(diagnostic.message);
        }
      }
      const errors = diagnostics.filter((d) => d.severity === 'error');
      if (errors.length) {
        throw new SourceDiagnosticError(errors, input);
      }
    };
    try {
      if (loader.resourcePath.endsWith('.gss')) {
        loader.addDependency(loader.resourcePath);
        const prepared = await prepare(loader.resourcePath);
        report(prepared.diagnostics);
        return { code: zeroRuntime ? 'export default {};\n' : prepared.module.moduleCode };
      }
      const input = { id: loader.resourcePath, source };
      const output = await prepareSource(adapter, input, {
        resolve: (specifier) =>
          new Promise((resolve, reject) => {
            loader.resolve(
              loader.context ?? dirname(loader.resourcePath),
              specifier,
              (error, id) => {
                if (error) {
                  reject(error);
                } else if (typeof id !== 'string') {
                  reject(new Error(`Cannot resolve GSS import: ${specifier}.`));
                } else {
                  resolve(id);
                }
              }
            );
          }),
        watch: (id) => loader.addDependency(id),
        prepare
      });
      if (!output) {
        return null;
      }
      report(output.stylesheetDiagnostics);
      if (output.transformed) {
        report(output.transformed.diagnostics, input);
      }
      return output.transformed;
    } catch (error) {
      if (error instanceof StylesheetPreparationError) {
        throw new SourceDiagnosticError(error.diagnostics, error.input);
      }
      throw error;
    }
  };
}

export function encodeAggregatePayload(payload: { css: string; sourceMap: unknown }): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

export function decodeAggregatePayload(resourceQuery: string): {
  css: string;
  sourceMap: unknown;
} {
  const encoded = new URLSearchParams(resourceQuery).get('gss');
  if (!encoded) {
    throw new Error('Missing GSS aggregate payload.');
  }
  return JSON.parse(Buffer.from(encoded, 'base64url').toString()) as {
    css: string;
    sourceMap: unknown;
  };
}

/** Write each content-addressed virtual module at most once to avoid redundant watch invalidations. */
export function createVirtualModuleWriter(
  write: (filePath: string, content: string) => void,
  initial: Iterable<string> = []
): (filePath: string, content: string) => void {
  const written = new Set<string>(initial);
  return (filePath, content) => {
    if (!written.has(filePath)) {
      written.add(filePath);
      write(filePath, content);
    }
  };
}

/** Materialize hoisted header `@layer` statements as sibling content-addressed virtual CSS modules. */
export function prepareAggregateCss(
  css: string,
  internalDir: string,
  writeVirtualModule: (filePath: string, content: string) => void
): string {
  return hoistImportHeaderLayers(css, (statement) => {
    const hash = createHash('sha256').update(statement).digest('hex').slice(0, 16);
    const fileName = `layers-${hash}.css`;
    writeVirtualModule(join(internalDir, fileName), `${statement}\n`);
    return `./${fileName}`;
  });
}
