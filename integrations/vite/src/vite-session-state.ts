import { readFile } from 'node:fs/promises';
import {
  createGssCompilerSession,
  type GssCompilerConfig,
  type GssCompilerSession
} from '@gss-l/compiler';
import {
  isFileLoadingAllowed,
  type EnvironmentModuleNode,
  type Rollup,
  type ViteDevServer
} from 'vite';
import type { createDevAssetOwner } from './dev-assets.js';
import type { createDevCssOwner } from './dev-css.js';
import type { SourceChange } from './dev-imports.js';
import { reportDiagnostics } from './diagnostics.js';
import {
  emitProductionAssets,
  isProductionStylesheet,
  type ProductionStylesheet
} from './production-assets.js';
import { reachableModuleIds } from './production-census.js';
import { emitProductionSnapshot } from './production-output.js';
import { readStylesheetAssets, type StylesheetAsset } from './stylesheet-assets.js';
import { fromVirtualGssId } from './virtual-id.js';

export const STYLESHEET_META = 'gss-l:stylesheet';

export type StylesheetInput = ProductionStylesheet & { paths: Set<string> };
type Replacement = {
  result: Promise<StylesheetInput | undefined>;
  input?: StylesheetInput;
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
  readonly sourceDependencies: Map<string, Set<string>>;
  readonly pendingSources: Map<string, Set<string>>;
  readonly transforms: WeakMap<Rollup.PluginContext, SourceChange>;
  readonly retiredImportLists: WeakSet<EnvironmentModuleNode['importedModules']>;
  readonly cachedStylesheets: Set<string>;
  readonly devStylesheets: Map<string, StylesheetInput>;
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
    sourceDependencies: new Map<string, Set<string>>(),
    pendingSources: new Map(),
    transforms: new WeakMap(),
    retiredImportLists: new WeakSet<EnvironmentModuleNode['importedModules']>(),
    cachedStylesheets: new Set<string>(),
    devStylesheets: new Map<string, StylesheetInput>(),
    assetDependencies: new Map<string, Set<string>>(),
    failedReplacements: new Set<string>(),
    latest: new Map<string, Replacement>()
  };
}

export function createSession(state: VitePluginState) {
  return createGssCompilerSession({
    projectRoot: state.projectRoot,
    namingMode: state.development ? 'development' : 'production',
    ...(state.compatibilityStages ? { compatibilityTargetStages: state.compatibilityStages } : {})
  });
}

export function resetViteSession(state: VitePluginState, disposeOwners: boolean): void {
  state.session = createSession(state);
  state.stylesheetReference = undefined;
  state.explicitSnapshot = undefined;
  state.trackedStylesheets.clear();
  state.sourceDependencies.clear();
  state.pendingSources.clear();
  state.latest.clear();
  state.cachedStylesheets.clear();
  state.devStylesheets.clear();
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
  state.devStylesheets.delete(id);
  state.assetDependencies.delete(id);
  state.failedReplacements.delete(id);
}

export function hasSourceImporter(
  imports: Map<string, Set<string>>,
  id: string,
  except?: string
): boolean {
  for (const [source, dependencies] of imports) {
    if (source !== except && dependencies.has(id)) {
      return true;
    }
  }
  return false;
}

export function replace(session: GssCompilerSession, id: string, input: ProductionStylesheet) {
  return session.replaceStylesheet({ id, source: input.source, assetReferences: input.assets });
}

export function commitDevStylesheet(state: VitePluginState, id: string, input: StylesheetInput) {
  state.assetDependencies.set(id, input.paths);
  state.devStylesheets.delete(id);
  state.devStylesheets.set(id, input);
  return state.failedReplacements.delete(id);
}

function startRead(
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
    let externalAssets: StylesheetAsset[] = [];
    const paths = new Set<string>();
    try {
      if (state.compatibilityError) {
        throw new Error(`GSS cannot follow Vite CSS targets: ${state.compatibilityError}`);
      }
      if (state.devServer && !isFileLoadingAllowed(state.devServer.config, physicalId)) {
        throw new Error(`Vite denied GSS file access: ${physicalId}`);
      }
      source = await read();
      ({ assets, externalAssets } = await readStylesheetAssets(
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
            state.devServer?.watcher.add(path);
            state.assetDependencies.set(
              physicalId,
              new Set([...(state.assetDependencies.get(physicalId) ?? []), path])
            );
          } else {
            watch?.(path);
          }
        },
        (path) => {
          if (state.devServer && !isFileLoadingAllowed(state.devServer.config, path)) {
            throw new Error(`Vite denied GSS asset access: ${path}`);
          }
        }
      ));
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
    task.input = { source, assets, externalAssets, paths };
    return task.input;
  })();
  return task;
}

function replaceLive(state: VitePluginState, id: string, input: StylesheetInput) {
  const result = replace(state.session, id, input);
  if (result.committed) {
    const recovered = commitDevStylesheet(state, id, input);
    state.cssOwner?.publish(recovered);
  } else {
    state.failedReplacements.add(id);
  }
  return result;
}

export async function replaceDevStylesheet(
  state: VitePluginState,
  id: string,
  read: () => string | Promise<string>
) {
  const task = startRead(state, id, read);
  const input = await task.result;
  if (input && state.latest.get(id) === task) {
    if (!state.devStylesheets.has(id) && hasSourceImporter(state.pendingSources, id)) {
      return { committed: false, diagnostics: [], source: input.source };
    }
    return { ...replaceLive(state, id, input), source: input.source };
  }
  return undefined;
}

export async function compileStylesheet(
  state: VitePluginState,
  context: Rollup.PluginContext,
  physicalId: string
) {
  const change = state.transforms.get(context);
  // Vite can preload a virtual dependency even when its importer ultimately fails.
  const preload =
    !change &&
    (!state.devStylesheets.has(physicalId) || !state.failedReplacements.has(physicalId)) &&
    hasSourceImporter(state.pendingSources, physicalId);
  let task =
    (preload && state.latest.get(physicalId)) ||
    startRead(
      state,
      physicalId,
      () => readFile(physicalId, 'utf8'),
      (path) => context.addWatchFile(path)
    );
  let input = await task.result;
  // Concurrent consumers follow the newest result, never the last-known-good on failure.
  while (state.latest.get(physicalId) !== task) {
    const next = state.latest.get(physicalId);
    if (!next) {
      context.error('GSS session was reset during compilation.');
    }
    task = next;
    input = await task.result;
  }
  if (!input) {
    context.error(`GSS stylesheet was invalidated: ${physicalId}`);
  }
  // A production load can be speculative. Only the final reachable graph owns names.
  const result =
    !state.development || change || preload
      ? replace(createSession(state), physicalId, input)
      : replaceLive(state, physicalId, input);
  if (change && !result.committed) {
    state.failedReplacements.add(physicalId);
  }
  reportDiagnostics(
    context,
    result.diagnostics.filter(({ severity }) => state.development || severity === 'error'),
    { id: physicalId, source: input.source }
  );
  if (!result.committed || !result.module) {
    context.error('GSS compilation failed.');
  }
  change?.compiled.set(physicalId, { input, schema: result.module.scopeSchema });
  return {
    artifact: result.module,
    source: input.source,
    assets: input.assets,
    externalAssets: input.externalAssets ?? []
  };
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
  const session = createSession(state);
  let hasStylesheets = false;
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
    hasStylesheets = true;
    assets.push(...(metadata.externalAssets ?? []), ...metadata.assets);
    const result = replace(session, physicalId, metadata);
    reportDiagnostics(context, result.diagnostics, { id: physicalId, source: metadata.source });
    if (!result.committed) {
      context.error('GSS census compilation failed.');
    }
  }
  if (!hasStylesheets && !state.stylesheetReference) {
    return;
  }
  const emittedAssets = emitProductionAssets(context, bundle, assets, state.base);
  return emitProductionSnapshot(
    context,
    bundle,
    (cssFileName) =>
      session.finalize({ resolveAssetUrl: emittedAssets.resolveForCss(cssFileName) }),
    state.base,
    deferMetadata,
    emittedAssets.discarded
  );
}
