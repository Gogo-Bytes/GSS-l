import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  GssCompilerConfig,
  GssSourceAdapter,
  ReplaceStylesheetInput,
  FinalizeGssOptions
} from '@gss-l/compiler';
import type { Compilation, Compiler, Module } from '@rspack/core';
import {
  createStylesheetPreparation,
  encodeAggregatePayload,
  prepareAggregateCss,
  prepareCandidateSnapshot,
  StylesheetPreparationError
} from '@gss-l/integration-preparation';
import {
  createSourceLoaderPreparation,
  SourceDiagnosticError,
  type GssLoaderContext
} from './source-loader.js';
import { installPublication } from './publication.js';

/** Internal wiring only; public plugin configuration and stylesheet asset IO are not defined here. */
export function installMainCompilation(
  compiler: Compiler,
  options: {
    config: GssCompilerConfig;
    adapter: GssSourceAdapter;
    read(id: string, compilation: Compilation): Promise<Omit<ReplaceStylesheetInput, 'id'>>;
    finalize?: FinalizeGssOptions;
  }
) {
  const name = 'GssMainCompilation';
  const internalDir = path.join(compiler.context, '.gss-internal');
  const aggregateId = path.join(internalDir, 'aggregate.css');
  const sourceLoader = fileURLToPath(new URL('./source-loader.js', import.meta.url));
  const aggregateLoader = fileURLToPath(new URL('./aggregate-loader.js', import.meta.url));
  const virtualModules = new compiler.rspack.experiments.VirtualModulesPlugin({
    [aggregateId]: ''
  });
  virtualModules.apply(compiler);
  const writtenVirtuals = new Set<string>([aggregateId]);
  const writeVirtual = (filePath: string, content: string) => {
    if (!writtenVirtuals.has(filePath)) {
      writtenVirtuals.add(filePath);
      virtualModules.writeModule(filePath, content);
    }
  };
  compiler.options.module.rules.push(
    { test: /\.gss$/, type: 'javascript/auto', use: [sourceLoader] },
    {
      test: (id: string) =>
        !id.startsWith(`${internalDir}${path.sep}`) &&
        !id.startsWith('data:') &&
        options.adapter.supports(id),
      enforce: 'pre',
      use: [sourceLoader]
    },
    {
      test: (id: string) => id === aggregateId,
      enforce: 'pre',
      sideEffects: true,
      use: [aggregateLoader]
    }
  );
  const publication = installPublication(compiler);
  const rounds = new WeakMap<
    Compilation,
    { prepare: ReturnType<typeof createStylesheetPreparation>; request?: string }
  >();
  compiler.hooks.thisCompilation.tap(name, (compilation) => {
    const prepare = createStylesheetPreparation(options.config, (id) =>
      options.read(id, compilation)
    );
    rounds.set(compilation, { prepare });
    const prepareSource = createSourceLoaderPreparation(options.adapter, prepare, {
      zeroRuntime: options.config.namingMode === 'production'
    });
    compiler.rspack.NormalModule.getCompilationHooks(compilation).loader.tap(name, (context) => {
      (context as GssLoaderContext).gssPrepareSource = prepareSource;
    });
  });
  compiler.hooks.finishMake.tapPromise(name, (compilation) =>
    runRspackFinishMake(
      compiler,
      compilation,
      rounds,
      publication,
      aggregateId,
      internalDir,
      writeVirtual,
      options
    )
  );
  compiler.hooks.afterCompile.tap(name, (compilation) => {
    const request = rounds.get(compilation)?.request;
    if (request) {
      registerAggregateDependencies(compilation, publication, request);
    }
  });
  return publication;
}

async function runRspackFinishMake(
  compiler: Compiler,
  compilation: Compilation,
  rounds: WeakMap<
    Compilation,
    { prepare: ReturnType<typeof createStylesheetPreparation>; request?: string }
  >,
  publication: ReturnType<typeof installPublication>,
  aggregateId: string,
  internalDir: string,
  writeVirtual: (filePath: string, content: string) => void,
  options: {
    config: GssCompilerConfig;
    finalize?: FinalizeGssOptions;
  }
): Promise<void> {
  const round = rounds.get(compilation);
  if (!round) {
    return;
  }
  try {
    const ids = collectReachableGssIds(compilation);
    const candidate = await prepareCandidateSnapshot(
      options.config,
      ids,
      round.prepare,
      options.finalize
    );
    publication.stage(compilation, candidate);
    const { css, sourceMap } = candidate.snapshot;
    const request = `${aggregateId}?gss=${encodeAggregatePayload({
      css: prepareAggregateCss(css, internalDir, writeVirtual),
      sourceMap: {
        ...structuredClone(sourceMap),
        sources: sourceMap.sources.map((id) => path.resolve(options.config.projectRoot, id))
      }
    })}`;
    round.request = request;
    // Attach the same aggregate to every current entry; do not partition global ordering by lazy chunk.
    for (const entryName of [...compilation.entries.keys()]) {
      const dependency = compiler.rspack.EntryPlugin.createDependency(request);
      await new Promise<void>((resolve, reject) =>
        compilation.addEntry(compiler.context, dependency, { name: entryName }, (error) =>
          error ? reject(error) : resolve()
        )
      );
    }
  } catch (error) {
    compilation.errors.push(toCompilationError(error));
  }
}

function registerAggregateDependencies(
  compilation: Compilation,
  publication: ReturnType<typeof installPublication>,
  request: string
): void {
  for (const module of compilation.modules) {
    if (!('resource' in module) || module.resource !== request) {
      continue;
    }
    publication.registerDependencies(compilation, {
      fileDependencies: module.buildInfo?.fileDependencies ?? [],
      contextDependencies: module.buildInfo?.contextDependencies ?? [],
      missingDependencies: module.buildInfo?.missingDependencies ?? []
    });
  }
}

function collectReachableGssIds(compilation: Compilation): Set<string> {
  const queue: Module[] = [];
  for (const entry of compilation.entries.values()) {
    for (const dependency of entry.dependencies) {
      const module = compilation.moduleGraph.getModule(dependency);
      if (module) {
        queue.push(module);
      }
    }
  }
  const seen = new Set<string>();
  const ids = new Set<string>();
  while (queue.length) {
    const module = queue.pop()!;
    if (seen.has(module.identifier())) {
      continue;
    }
    seen.add(module.identifier());
    if (
      'resource' in module &&
      typeof module.resource === 'string' &&
      module.resource.endsWith('.gss')
    ) {
      ids.add(module.resource);
    }
    for (const connection of compilation.moduleGraph.getOutgoingConnections(module)) {
      if (connection.module) {
        queue.push(connection.module);
      }
    }
  }
  return ids;
}

function toCompilationError(error: unknown): Error {
  if (error instanceof StylesheetPreparationError) {
    return new SourceDiagnosticError(error.diagnostics, error.input);
  }
  return error instanceof Error ? error : new Error(String(error));
}
