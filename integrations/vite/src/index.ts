import { readFile, realpath } from 'node:fs/promises';
import { posix } from 'node:path';
import type { GssSourceAdapter, ScopeSchema } from '@gss-l/compiler';
import {
  normalizePath,
  type EnvironmentModuleNode,
  type HtmlTagDescriptor,
  type Plugin,
  type ResolvedConfig,
  type Rollup
} from 'vite';
import { hasCentralStylesheet } from './central-html.js';
import { resolveViteCssTargets } from './css-targets.js';
import { createDevAssetOwner } from './dev-assets.js';
import { createDevCssOwner } from './dev-css.js';
import { assertCurrentSource, beginSourceImports, createDevImportPlugin } from './dev-imports.js';
import { reportDiagnostics } from './diagnostics.js';
import {
  createStylesheetUrlOutputPlugin,
  emitProductionMetadata,
  linkProductionStylesheet
} from './production-output.js';
import {
  CENTRAL_CSS_URL,
  LINKED_CSS_URL,
  STYLESHEET_URL_ID,
  STYLESHEET_URL_IMPORT,
  fromVirtualGssId,
  resolveCentralCssId,
  toVirtualGssId
} from './virtual-id.js';
import {
  STYLESHEET_META,
  compileStylesheet,
  createVitePluginState,
  discardStylesheet,
  emitViteProductionSnapshot,
  hasSourceImporter,
  replaceDevStylesheet,
  resetViteSession,
  type VitePluginState
} from './vite-session-state.js';

export type GssOptions = { adapter: GssSourceAdapter };

function readDevSnapshot(state: VitePluginState) {
  const resolveAssetUrl = state.assetOwner?.resolve(state.devStylesheets.values());
  return state.session.finalize(resolveAssetUrl ? { resolveAssetUrl } : undefined);
}

function stylesheetUrlModule(state: VitePluginState, context: Rollup.PluginContext): string {
  if (state.development) {
    return `export default ${JSON.stringify(`${state.base}${LINKED_CSS_URL.slice(1)}`)};`;
  }
  // Native forward reference: Rolldown cannot defer an emitted asset's source.
  state.stylesheetReference ??= context.emitFile({
    type: 'asset',
    name: 'gss-url-placeholder',
    source: ''
  });
  return `export default import.meta.ROLLUP_FILE_URL_${state.stylesheetReference};`;
}

export function gss({ adapter }: GssOptions): Plugin[] {
  if (!adapter) {
    throw new Error('gss({ adapter }) requires an explicit framework Adapter.');
  }
  const state = createVitePluginState();

  const plugin: Plugin = {
    name: 'gss-l',
    enforce: 'pre',
    async configResolved(config) {
      await configureViteState(state, config);
    },
    buildStart() {
      if (!state.development) {
        resetViteSession(state, false);
      }
    },
    shouldTransformCachedModule({ id }) {
      if (id === STYLESHEET_URL_ID) {
        return true;
      }
      if (!state.development && fromVirtualGssId(id)) {
        state.cachedStylesheets.add(id);
        return true;
      }
    },
    renderStart() {
      if (state.development || !state.stylesheetReference) {
        return;
      }
      // Wait for the full graph, including lazy Modules, before finalizing the href asset.
      state.explicitSnapshot = emitViteProductionSnapshot(state, this, {}, true);
    },
    resolveFileUrl({ referenceId, chunkId }) {
      if (referenceId !== state.stylesheetReference || !state.explicitSnapshot) {
        return null;
      }
      const fileName = state.explicitSnapshot.cssAsset;
      const relativePath = posix.relative(posix.dirname(chunkId), fileName);
      if (state.base === '' || state.base === './') {
        return `new URL(${JSON.stringify(relativePath)}, import.meta.url).href`;
      }
      return JSON.stringify(state.base + fileName.split('/').map(encodeURIComponent).join('/'));
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        if (state.development) {
          return;
        }
        if (state.explicitSnapshot) {
          emitProductionMetadata(this, bundle, state.explicitSnapshot.metadata);
          linkProductionStylesheet(bundle, state.explicitSnapshot.cssAsset, state.base);
        } else {
          emitViteProductionSnapshot(state, this, bundle);
        }
      }
    },
    configureServer(server) {
      state.devServer = server;
      state.assetOwner = createDevAssetOwner(server);
      state.cssOwner = createDevCssOwner(server, () => readDevSnapshot(state));
      return state.assetOwner.install;
    },
    closeBundle() {
      resetViteSession(state, true);
    },
    async hotUpdate(context) {
      return handleViteHotUpdate(state, this, context);
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => injectViteDevHtmlTag(state, html)
    },
    async resolveId(source, importer) {
      return resolveViteId(state, this, source, importer);
    },
    async load(id) {
      return loadViteModule(state, this, id);
    },
    async transform(source, id) {
      return transformViteModule(state, adapter, this, source, id);
    }
  };
  return [
    plugin,
    createDevImportPlugin(state),
    createStylesheetUrlOutputPlugin(
      () => state.explicitSnapshot,
      () => state.stylesheetReference
    )
  ];
}

function injectViteDevHtmlTag(state: VitePluginState, html: string): string | HtmlTagDescriptor[] {
  if (
    !state.development ||
    hasCentralStylesheet(html, state.centralCssHref) ||
    hasCentralStylesheet(html, `${state.base}${LINKED_CSS_URL.slice(1)}`)
  ) {
    return html;
  }
  return [
    {
      tag: 'link',
      attrs: { rel: 'stylesheet', href: state.centralCssHref, 'data-gss-dev': '' },
      injectTo: 'head'
    }
  ];
}

async function configureViteState(state: VitePluginState, config: ResolvedConfig): Promise<void> {
  state.development = config.command === 'serve';
  state.base = config.base;
  state.centralCssHref = `${state.base}${CENTRAL_CSS_URL.slice(1)}`;
  state.projectRoot = normalizePath(await realpath(config.root));
  state.publicDir = config.publicDir
    ? normalizePath(await realpath(config.publicDir).catch(() => config.publicDir))
    : '';
  const compatibility = resolveViteCssTargets(config);
  state.compatibilityStages = compatibility.stages;
  state.compatibilityError = compatibility.error;
  resetViteSession(state, true);
}

type ViteHotUpdateHook = Extract<Plugin['hotUpdate'], (...args: never[]) => unknown>;
type ViteHotUpdateThis = ThisParameterType<ViteHotUpdateHook>;
type ViteHotUpdateOptions = Parameters<ViteHotUpdateHook>[0];

function collectAffectedImporters(
  state: VitePluginState,
  graph: ViteHotUpdateThis['environment']['moduleGraph'],
  stylesheetId: string,
  target: Set<EnvironmentModuleNode>
): void {
  const virtual = graph.getModuleById(toVirtualGssId(stylesheetId));
  if (virtual) {
    target.add(virtual);
  }
  for (const [sourceId, dependencies] of [...state.sourceDependencies, ...state.pendingSources]) {
    if (!dependencies.has(stylesheetId)) {
      continue;
    }
    const source = graph.getModuleById(sourceId);
    if (source) {
      target.add(source);
    }
  }
}

async function invalidateImporters(
  state: VitePluginState,
  graph: ViteHotUpdateThis['environment']['moduleGraph'],
  modules: Set<EnvironmentModuleNode>,
  timestamp: number
) {
  for (const module of modules) {
    graph.invalidateModule(module, new Set(), timestamp, true);
  }
  // A failed initial transform has no client-side module to request the retry.
  // One successful switch can release the name blocking another importer.
  let pending = [...modules].filter((module) => module.id && state.pendingSources.has(module.id));
  while (pending.length) {
    const results = await Promise.allSettled(
      pending.map((module) => state.devServer?.environments.client?.transformRequest(module.url))
    );
    const failed = pending.filter((_, index) => results[index]?.status === 'rejected');
    if (failed.length === pending.length) {
      throw results.find((result) => result.status === 'rejected')!.reason;
    }
    pending = failed;
  }
  return [...modules];
}

async function handleAssetHotUpdate(
  state: VitePluginState,
  pluginContext: ViteHotUpdateThis,
  context: ViteHotUpdateOptions,
  physicalId: string
): Promise<EnvironmentModuleNode[] | undefined> {
  const owners = [...state.assetDependencies]
    .filter(([, paths]) => paths.has(physicalId))
    .map(([id]) => id);
  if (owners.length === 0) {
    return undefined;
  }
  const graph = pluginContext.environment.moduleGraph;
  const changed = new Set<EnvironmentModuleNode>();
  for (const owner of owners) {
    const before = JSON.stringify(state.session.getScopeSchema(owner));
    const result = await replaceDevStylesheet(state, owner, () => readFile(owner, 'utf8'));
    if (!result) {
      continue;
    }
    reportDiagnostics(pluginContext, result.diagnostics, { id: owner, source: result.source });
    if (
      hasSourceImporter(state.pendingSources, owner) ||
      before !== JSON.stringify(state.session.getScopeSchema(owner))
    ) {
      collectAffectedImporters(state, graph, owner, changed);
    }
  }
  return invalidateImporters(state, graph, changed, context.timestamp);
}

async function handleViteHotUpdate(
  state: VitePluginState,
  pluginContext: ViteHotUpdateThis,
  context: ViteHotUpdateOptions
): Promise<EnvironmentModuleNode[] | void> {
  if (pluginContext.environment.name !== 'client') {
    return;
  }
  const physicalId = normalizePath(context.file);
  if (!state.trackedStylesheets.has(physicalId)) {
    return handleAssetHotUpdate(state, pluginContext, context, physicalId);
  }
  const graph = pluginContext.environment.moduleGraph;
  const modules = new Set(context.modules);
  collectAffectedImporters(state, graph, physicalId, modules);
  if (
    context.type === 'delete' &&
    hasSourceImporter(state.sourceDependencies, physicalId) &&
    state.session.getScopeSchema(physicalId)
  ) {
    state.latest.set(physicalId, { result: Promise.resolve(undefined) });
    state.assetDependencies.delete(physicalId);
    state.failedReplacements.add(physicalId);
    pluginContext.error({
      id: physicalId,
      message: `Referenced GSS stylesheet is missing: ${physicalId}`
    });
  }
  if (context.type === 'delete') {
    discardStylesheet(state, physicalId);
    state.cssOwner?.publish();
  } else {
    const before = JSON.stringify(state.session.getScopeSchema(physicalId));
    const result = await replaceDevStylesheet(state, physicalId, context.read);
    if (!result) {
      return [];
    }
    reportDiagnostics(pluginContext, result.diagnostics, { id: physicalId, source: result.source });
    if (
      result.committed &&
      !hasSourceImporter(state.pendingSources, physicalId) &&
      before === JSON.stringify(state.session.getScopeSchema(physicalId))
    ) {
      return [];
    }
  }
  return invalidateImporters(state, graph, modules, context.timestamp);
}

async function transformViteModule(
  state: VitePluginState,
  adapter: GssSourceAdapter,
  pluginContext: Rollup.PluginContext & { environment: { name: string } },
  source: string,
  id: string
) {
  if (id === STYLESHEET_URL_ID) {
    return { code: stylesheetUrlModule(state, pluginContext), map: null };
  }
  const physicalId = fromVirtualGssId(id);
  if (physicalId && state.cachedStylesheets.delete(id)) {
    pluginContext.addWatchFile(physicalId);
    const compiled = await compileStylesheet(state, pluginContext, physicalId);
    return {
      code: 'export default {};\n',
      moduleSideEffects: false,
      meta: {
        [STYLESHEET_META]: {
          source: compiled.source,
          assets: compiled.assets,
          externalAssets: compiled.externalAssets
        }
      }
    };
  }
  if (!adapter.supports(id)) {
    return null;
  }
  const imports = adapter.discoverImports({ id, source });
  const clientSource = state.development && pluginContext.environment.name === 'client';
  const pending = clientSource
    ? beginSourceImports(state, pluginContext, id, imports.length > 0)
    : undefined;
  if (!imports.length) {
    return null;
  }
  const next = pending ?? new Set<string>();
  const dependencies = new Map<string, string>();
  for (const importId of new Set(imports)) {
    const resolved = await pluginContext.resolve(importId, id, { skipSelf: false });
    assertCurrentSource(state, pluginContext, id);
    const physicalDepId =
      resolved && !resolved.external ? fromVirtualGssId(resolved.id) : undefined;
    if (!physicalDepId) {
      pluginContext.error(`Cannot resolve GSS dependency ${importId} from ${id}.`);
    }
    pluginContext.addWatchFile(physicalDepId);
    dependencies.set(importId, physicalDepId);
    next.add(physicalDepId);
  }
  const schemas = new Map<string, ScopeSchema>();
  for (const dependency of next) {
    const { artifact } = await compileStylesheet(state, pluginContext, dependency);
    assertCurrentSource(state, pluginContext, id);
    schemas.set(dependency, artifact.scopeSchema);
  }
  const result = adapter.transform({
    id,
    source,
    resolveScopeSchema(importId) {
      const file = dependencies.get(importId);
      if (!file) {
        return undefined;
      }
      return state.development && state.pendingSources.get(id) !== next
        ? state.session.getScopeSchema(file)
        : schemas.get(file);
    }
  });
  reportDiagnostics(pluginContext, result.diagnostics, { id, source });
  return { code: result.code, ...(result.map ? { map: JSON.stringify(result.map) } : {}) };
}

async function resolveViteId(
  state: VitePluginState,
  pluginContext: Rollup.PluginContext,
  source: string,
  importer: string | undefined
) {
  if (source === STYLESHEET_URL_IMPORT || source === STYLESHEET_URL_ID) {
    return STYLESHEET_URL_ID;
  }
  if (state.development && resolveCentralCssId(source)) {
    return resolveCentralCssId(source);
  }
  if (fromVirtualGssId(source)) {
    return source;
  }
  if (!source.endsWith('.gss') || source.startsWith('\0')) {
    return null;
  }
  const resolved = await pluginContext.resolve(source, importer, { skipSelf: true });
  if (!resolved || resolved.external) {
    return null;
  }
  return toVirtualGssId(normalizePath(await realpath(resolved.id)));
}

async function loadViteModule(
  state: VitePluginState,
  pluginContext: Rollup.PluginContext,
  id: string
) {
  if (id === STYLESHEET_URL_ID) {
    return stylesheetUrlModule(state, pluginContext);
  }
  if (state.development && resolveCentralCssId(id)) {
    return readDevSnapshot(state).css;
  }
  const physicalId = fromVirtualGssId(id);
  if (!physicalId) {
    return null;
  }
  pluginContext.addWatchFile(physicalId);
  const { artifact, source, assets, externalAssets } = await compileStylesheet(
    state,
    pluginContext,
    physicalId
  );
  return state.development
    ? artifact.moduleCode
    : {
        code: 'export default {};\n',
        moduleSideEffects: false,
        meta: { [STYLESHEET_META]: { source, assets, externalAssets } }
      };
}
