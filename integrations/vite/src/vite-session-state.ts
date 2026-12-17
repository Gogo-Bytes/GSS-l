import { readFile } from 'node:fs/promises';
import {
  createGssCompilerSession,
  type GssCompilerConfig,
  type GssCompilerSession,
  type ReplaceStylesheetResult
} from '@gss-l/compiler';
import {
  isFileLoadingAllowed,
  type EnvironmentModuleNode,
  type Rollup,
  type ViteDevServer
} from 'vite';
import type { createDevAssetOwner } from './dev-assets.js';
import type { createDevCssOwner } from './dev-css.js';
import { reportDiagnostics } from './diagnostics.js';
import {
  emitProductionAssets,
  isProductionStylesheet,
  type ProductionStylesheet
} from './production-assets.js';
import { reachableModuleIds } from './production-census.js';
import { emitProductionSnapshot } from './production-output.js';
import { readStylesheetAssets, type StylesheetAsset } from './stylesheet-assets.js';
import { fromVirtualGssId, toVirtualGssId } from './virtual-id.js';

export const STYLESHEET_META = 'gss-l:stylesheet';

export type Replacement = {
  result: Promise<(ReplaceStylesheetResult & ProductionStylesheet) | undefined>;
};

export type VitePluginState = {
  session: GssCompilerSession;
  projectRoot: string;
  publicDir: string;
  compatibilityStages: GssCompilerConfig['compatibilityTargetStages'];
  compatibilityError: string | undefined;
  development: boolean;
  devServer: ViteDevServer | undefined;
  centralCssHref: string;
  base: string;
  stylesheetReference: string | undefined;
  explicitSnapshot: ReturnType<typeof emitProductionSnapshot> | undefined;
  cssOwner: ReturnType<typeof createDevCssOwner> | undefined;
  assetOwner: ReturnType<typeof createDevAssetOwner> | undefined;
  readonly trackedStylesheets: Set<string>;
  readonly compiledInSession: Set<string>;
  readonly sourceDependencies: Map<string, Set<string>>;
  readonly retiredImportLists: WeakSet<EnvironmentModuleNode['importedModules']>;
  readonly cachedStylesheets: Set<string>;
  readonly devAssets: Map<string, StylesheetAsset[]>;
  readonly assetDependencies: Map<string, Set<string>>;
  readonly failedReplacements: Set<string>;
  readonly latest: Map<string, Replacement>;
};

export function createVitePluginState(): VitePluginState {
  return {
    session: undefined as unknown as GssCompilerSession,
    projectRoot: '',
    publicDir: '',
    compatibilityStages: undefined,
    compatibilityError: undefined,
    development: false,
    devServer: undefined,
    centralCssHref: '',
    base: '/',
    stylesheetReference: undefined,
    explicitSnapshot: undefined,
    cssOwner: undefined,
    assetOwner: undefined,
    trackedStylesheets: new Set<string>(),
    compiledInSession: new Set<string>(),
    sourceDependencies: new Map<string, Set<string>>(),
    retiredImportLists: new WeakSet<EnvironmentModuleNode['importedModules']>(),
    cachedStylesheets: new Set<string>(),
    devAssets: new Map<string, StylesheetAsset[]>(),
    assetDependencies: new Map<string, Set<string>>(),
    failedReplacements: new Set<string>(),
    latest: new Map<string, Replacement>()
  };
}

export function resetViteSession(state: VitePluginState, disposeOwners: boolean): void {
  state.session = createGssCompilerSession({
    projectRoot: state.projectRoot,
    namingMode: state.development ? 'development' : 'production',
    ...(state.compatibilityStages ? { compatibilityTargetStages: state.compatibilityStages } : {})
  });
  state.stylesheetReference = undefined;
  state.explicitSnapshot = undefined;
  state.trackedStylesheets.clear();
  state.compiledInSession.clear();
  state.sourceDependencies.clear();
  state.latest.clear();
  state.cachedStylesheets.clear();
  state.devAssets.clear();
  state.assetDependencies.clear();
  state.failedReplacements.clear();
  if (disposeOwners) {
    state.cssOwner?.dispose();
    state.assetOwner?.dispose();
    state.assetOwner = undefined;
    state.cssOwner = undefined;
    state.devServer = undefined;
  }
}

export function discardStylesheet(state: VitePluginState, id: string): void {
  state.latest.set(id, { result: Promise.resolve(undefined) });
  state.session.invalidate(id);
  state.compiledInSession.delete(id);
  state.devAssets.delete(id);
  state.assetDependencies.delete(id);
  state.failedReplacements.delete(id);
}

export function hasSourceImporter(state: VitePluginState, id: string): boolean {
  for (const dependencies of state.sourceDependencies.values()) {
    if (dependencies.has(id)) {
      return true;
    }
  }
  return false;
}

export function finishSourceImports(state: VitePluginState, id: string, next: Set<string>): void {
  // The adapter runs before Vite resolves all of the importer's other imports.
  // Keep its previous dependencies until the host accepts this version of the source.
  const previous = state.sourceDependencies.get(id);
  if (!previous) {
    return;
  }
  const removed = [...previous].filter((dependency) => !next.has(dependency));
  if (!removed.length) {
    return;
  }
  const client = state.devServer?.environments.client;
  const module = client?.moduleGraph.getModuleById(id);
  if (!client || !module) {
    return;
  }
  const priorEdges = module.importedModules;
  // Join the current request without awaiting it inside its own transform hook.
  void client.transformRequest(module.url).then(
    (result) => {
      if (
        !result ||
        module.transformResult !== result ||
        state.sourceDependencies.get(id) !== previous
      ) {
        return;
      }
      // Vite 7 skips updating its graph when the new JS has no imports at all.
      if (!next.size && module.importedModules === priorEdges) {
        state.retiredImportLists.add(priorEdges);
      }
      if (next.size) {
        state.sourceDependencies.set(id, next);
      } else {
        state.sourceDependencies.delete(id);
      }
      for (const dependency of removed) {
        if (hasSourceImporter(state, dependency)) {
          continue;
        }
        const virtual = client.moduleGraph.getModuleById(toVirtualGssId(dependency));
        // Vite 8 can list the virtual module as its own importer after a hot update.
        if (
          virtual &&
          [...virtual.importers].some(
            (importer) =>
              importer !== virtual && !state.retiredImportLists.has(importer.importedModules)
          )
        ) {
          continue;
        }
        discardStylesheet(state, dependency);
        state.trackedStylesheets.delete(dependency);
      }
      state.cssOwner?.publish();
    },
    () => {
      /* A failed importer keeps the previous successful contribution. */
    }
  );
}

export function startReplacement(
  state: VitePluginState,
  physicalId: string,
  read: () => string | Promise<string>,
  watch?: (path: string) => void
): Replacement {
  state.trackedStylesheets.add(physicalId);
  const task: Replacement = { result: Promise.resolve(undefined) };
  state.latest.set(physicalId, task);
  task.result = (async () => {
    let source: string;
    let assets: StylesheetAsset[] = [];
    const paths = new Set<string>();
    try {
      if (state.compatibilityError) {
        throw new Error(`GSS cannot follow Vite CSS targets: ${state.compatibilityError}`);
      }
      if (state.devServer && !isFileLoadingAllowed(state.devServer.config, physicalId)) {
        throw new Error(`Vite denied GSS file access: ${physicalId}`);
      }
      source = await read();
      assets = await readStylesheetAssets(
        physicalId,
        source,
        state.projectRoot,
        state.publicDir,
        (path) => {
          if (state.latest.get(physicalId) !== task) {
            return;
          }
          paths.add(path);
          if (state.development) {
            state.assetDependencies.set(
              physicalId,
              new Set([...(state.assetDependencies.get(physicalId) ?? []), path])
            );
            state.devServer?.watcher.add(path);
          } else {
            watch?.(path);
          }
        },
        (path) => {
          if (state.devServer && !isFileLoadingAllowed(state.devServer.config, path)) {
            throw new Error(`Vite denied GSS asset access: ${path}`);
          }
        }
      );
    } catch (error) {
      if (state.latest.get(physicalId) === task) {
        if (state.development) {
          state.failedReplacements.add(physicalId);
        }
        throw error;
      }
      return undefined;
    }
    if (state.latest.get(physicalId) !== task) {
      return undefined;
    }
    const result = state.session.replaceStylesheet({
      id: physicalId,
      source,
      assetReferences: assets.map(({ url, identity }) => ({ url, identity }))
    });
    if (result.committed) {
      state.compiledInSession.add(physicalId);
    }
    if (!result.committed && state.development) {
      state.failedReplacements.add(physicalId);
    }
    if (result.committed && state.development) {
      state.devAssets.delete(physicalId);
      state.devAssets.set(physicalId, assets);
      state.assetDependencies.set(physicalId, paths);
      state.cssOwner?.publish(state.failedReplacements.delete(physicalId));
    }
    return { ...result, source, assets };
  })();
  return task;
}

export async function compileStylesheet(
  state: VitePluginState,
  context: Rollup.PluginContext,
  physicalId: string
) {
  let task = startReplacement(
    state,
    physicalId,
    () => readFile(physicalId, 'utf8'),
    (path) => context.addWatchFile(path)
  );
  let result = await task.result;
  // Concurrent consumers follow the newest result, never the last-known-good on failure.
  while (state.latest.get(physicalId) !== task) {
    const next = state.latest.get(physicalId);
    if (!next) {
      context.error('GSS session was reset during compilation.');
    }
    task = next;
    result = await task.result;
  }
  if (!result) {
    context.error(`GSS stylesheet was invalidated: ${physicalId}`);
  }
  reportDiagnostics(
    context,
    result.diagnostics.filter(({ severity }) => state.development || severity === 'error'),
    { id: physicalId, source: result.source }
  );
  if (!result.committed || !result.module) {
    context.error('GSS compilation failed.');
  }
  return { artifact: result.module, source: result.source, assets: result.assets };
}

export function emitViteProductionSnapshot(
  state: VitePluginState,
  context: Rollup.PluginContext,
  bundle: Rollup.OutputBundle,
  deferMetadata = false
) {
  const reachableIds = reachableModuleIds(context);
  if (state.compatibilityError && reachableIds.some((id) => fromVirtualGssId(id))) {
    context.error(`GSS cannot follow Vite CSS targets: ${state.compatibilityError}`);
  }
  const reachablePhysical = new Set<string>();
  const assets: StylesheetAsset[] = [];
  for (const id of reachableIds) {
    const physicalId = fromVirtualGssId(id);
    const info = context.getModuleInfo(id);
    if (!physicalId || info?.isExternal) {
      continue;
    }
    const metadata: unknown = info?.meta[STYLESHEET_META];
    if (!isProductionStylesheet(metadata)) {
      context.error(`Missing GSS source snapshot for ${physicalId}.`);
    }
    reachablePhysical.add(physicalId);
    assets.push(...metadata.assets);
    if (!state.compiledInSession.has(physicalId)) {
      const result = state.session.replaceStylesheet({
        id: physicalId,
        source: metadata.source,
        assetReferences: metadata.assets
      });
      reportDiagnostics(context, result.diagnostics, { id: physicalId, source: metadata.source });
      if (!result.committed) {
        context.error('GSS census compilation failed.');
      }
      state.compiledInSession.add(physicalId);
    }
  }
  for (const compiledId of [...state.compiledInSession]) {
    if (!reachablePhysical.has(compiledId)) {
      state.session.invalidate(compiledId);
      state.compiledInSession.delete(compiledId);
    }
  }
  if (reachablePhysical.size === 0 && !state.stylesheetReference) {
    return;
  }
  const resolveAssetUrl = emitProductionAssets(context, assets, state.base);
  return emitProductionSnapshot(
    context,
    bundle,
    (cssFileName) => state.session.finalize({ resolveAssetUrl: resolveAssetUrl(cssFileName) }),
    state.base,
    deferMetadata
  );
}
