import { readFile, realpath } from 'node:fs/promises';
import { posix } from 'node:path';
import type { GssSourceAdapter } from '@gss-l/compiler';
import { normalizePath, type HtmlTagDescriptor, type Plugin, type Rollup } from 'vite';
import { hasCentralStylesheet } from './central-html.js';
import { resolveViteCssTargets } from './css-targets.js';
import { createDevAssetOwner } from './dev-assets.js';
import { createDevCssOwner } from './dev-css.js';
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
  finishSourceImports,
  hasSourceImporter,
  resetViteSession,
  startReplacement,
  type VitePluginState
} from './vite-session-state.js';

export type GssOptions = { adapter: GssSourceAdapter };

function readDevSnapshot(state: VitePluginState) {
  const resolveAssetUrl = state.assetOwner?.resolve(state.devAssets.values());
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
      state.development = config.command === 'serve';
      state.base = config.base;
      state.centralCssHref = `${state.base}${CENTRAL_CSS_URL.slice(1)}`;
      state.projectRoot = normalizePath(await realpath(config.root));
      state.publicDir = config.publicDir;
      const compatibility = resolveViteCssTargets(config);
      state.compatibilityStages = compatibility.stages;
      state.compatibilityError = compatibility.error;
      resetViteSession(state, true);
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
      if (this.environment.name !== 'client') {
        return;
      }
      const physicalId = normalizePath(context.file);
      const graph = this.environment.moduleGraph;
      const collectAffectedImporters = (
        stylesheetId: string,
        target: Set<NonNullable<ReturnType<typeof graph.getModuleById>>>
      ) => {
        const virtual = graph.getModuleById(toVirtualGssId(stylesheetId));
        if (virtual) {
          target.add(virtual);
        }
        for (const [sourceId, dependencies] of state.sourceDependencies) {
          if (!dependencies.has(stylesheetId)) {
            continue;
          }
          const source = graph.getModuleById(sourceId);
          if (source) {
            target.add(source);
          }
        }
      };

      if (!state.trackedStylesheets.has(physicalId)) {
        const owners = [...state.assetDependencies]
          .filter(([, paths]) => paths.has(physicalId))
          .map(([id]) => id);
        if (owners.length === 0) {
          return;
        }
        const changed = new Set<NonNullable<ReturnType<typeof graph.getModuleById>>>();
        for (const owner of owners) {
          const before = JSON.stringify(state.session.getScopeSchema(owner));
          const task = startReplacement(state, owner, () => readFile(owner, 'utf8'));
          const result = await task.result;
          if (state.latest.get(owner) !== task) {
            continue;
          }
          if (result) {
            reportDiagnostics(this, result.diagnostics, { id: owner, source: result.source });
          }
          if (before !== JSON.stringify(state.session.getScopeSchema(owner))) {
            collectAffectedImporters(owner, changed);
          }
        }
        for (const module of changed) {
          graph.invalidateModule(module, new Set(), context.timestamp, true);
        }
        return [...changed];
      }

      const modules = new Set(context.modules);
      collectAffectedImporters(physicalId, modules);
      if (
        context.type === 'delete' &&
        hasSourceImporter(state, physicalId) &&
        state.session.getScopeSchema(physicalId)
      ) {
        state.latest.set(physicalId, { result: Promise.resolve(undefined) });
        state.assetDependencies.delete(physicalId);
        state.failedReplacements.add(physicalId);
        this.error({
          id: physicalId,
          message: `Referenced GSS stylesheet is missing: ${physicalId}`
        });
      }
      if (context.type === 'delete') {
        discardStylesheet(state, physicalId);
        state.cssOwner?.publish();
      } else {
        const before = JSON.stringify(state.session.getScopeSchema(physicalId));
        const task = startReplacement(state, physicalId, context.read);
        const result = await task.result;
        if (state.latest.get(physicalId) !== task) {
          return [];
        }
        if (result) {
          reportDiagnostics(this, result.diagnostics, { id: physicalId, source: result.source });
        }
        if (
          result?.committed &&
          before === JSON.stringify(state.session.getScopeSchema(physicalId))
        ) {
          return [];
        }
      }
      for (const module of modules) {
        graph.invalidateModule(module, new Set(), context.timestamp, true);
      }
      return [...modules];
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (
          !state.development ||
          hasCentralStylesheet(html, state.centralCssHref) ||
          hasCentralStylesheet(html, `${state.base}${LINKED_CSS_URL.slice(1)}`)
        ) {
          return html;
        }
        const tags: HtmlTagDescriptor[] = [
          {
            tag: 'link',
            attrs: { rel: 'stylesheet', href: state.centralCssHref, 'data-gss-dev': '' },
            injectTo: 'head'
          }
        ];
        return tags;
      }
    },
    async resolveId(source, importer) {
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
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (!resolved || resolved.external) {
        return null;
      }
      return toVirtualGssId(normalizePath(await realpath(resolved.id)));
    },
    async load(id) {
      if (id === STYLESHEET_URL_ID) {
        return stylesheetUrlModule(state, this);
      }
      if (state.development && resolveCentralCssId(id)) {
        return readDevSnapshot(state).css;
      }
      const physicalId = fromVirtualGssId(id);
      if (!physicalId) {
        return null;
      }
      this.addWatchFile(physicalId);
      const { artifact, source, assets } = await compileStylesheet(state, this, physicalId);
      return state.development
        ? artifact.moduleCode
        : {
            code: 'export default {};\n',
            moduleSideEffects: false,
            meta: { [STYLESHEET_META]: { source, assets } }
          };
    },
    async transform(source, id) {
      if (id === STYLESHEET_URL_ID) {
        return { code: stylesheetUrlModule(state, this), map: null };
      }
      const physicalId = fromVirtualGssId(id);
      if (physicalId && state.cachedStylesheets.delete(id)) {
        this.addWatchFile(physicalId);
        const compiled = await compileStylesheet(state, this, physicalId);
        return {
          code: 'export default {};\n',
          moduleSideEffects: false,
          meta: { [STYLESHEET_META]: { source: compiled.source, assets: compiled.assets } }
        };
      }
      if (!adapter.supports(id)) {
        return null;
      }
      const imports = adapter.discoverImports({ id, source });
      const clientSource = state.development && this.environment.name === 'client';
      if (imports.length === 0) {
        if (clientSource) {
          finishSourceImports(state, id, new Set());
        }
        return null;
      }
      const dependencies = new Map<string, string>();
      for (const importId of new Set(imports)) {
        const resolved = await this.resolve(importId, id, { skipSelf: false });
        const physicalDepId =
          resolved && !resolved.external ? fromVirtualGssId(resolved.id) : undefined;
        if (!physicalDepId) {
          this.error(`Cannot resolve GSS dependency ${importId} from ${id}.`);
        }
        this.addWatchFile(physicalDepId);
        if (clientSource) {
          const watched = state.sourceDependencies.get(id) ?? new Set<string>();
          watched.add(physicalDepId);
          state.sourceDependencies.set(id, watched);
        }
        await compileStylesheet(state, this, physicalDepId);
        dependencies.set(importId, physicalDepId);
      }
      const result = adapter.transform({
        id,
        source,
        resolveScopeSchema(importId) {
          const physicalDepId = dependencies.get(importId);
          return physicalDepId ? state.session.getScopeSchema(physicalDepId) : undefined;
        }
      });
      reportDiagnostics(this, result.diagnostics, { id, source });
      if (clientSource) {
        finishSourceImports(state, id, new Set(dependencies.values()));
      }
      return { code: result.code, ...(result.map ? { map: JSON.stringify(result.map) } : {}) };
    }
  };
  return [
    plugin,
    createStylesheetUrlOutputPlugin(
      () => state.explicitSnapshot,
      () => state.stylesheetReference
    )
  ];
}
