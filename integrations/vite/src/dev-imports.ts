import type { GssCompilerSession, ScopeSchema } from '@gss-l/compiler';
import type { EnvironmentModuleNode, Plugin, Rollup } from 'vite';
import { reportDiagnostics } from './diagnostics.js';
import { fromVirtualGssId, toVirtualGssId } from './virtual-id.js';
import {
  commitDevStylesheet,
  createSession,
  discardStylesheet,
  hasSourceImporter,
  replace,
  type StylesheetInput,
  type VitePluginState
} from './vite-session-state.js';

type CompiledImport = { input: StylesheetInput; schema: ScopeSchema };
export type SourceChange = {
  next: Set<string>;
  priorEdges: EnvironmentModuleNode['importedModules'] | undefined;
  compiled: Map<string, CompiledImport>;
};

function releaseStylesheet(state: VitePluginState, file: string) {
  state.devStylesheets.delete(file);
  // A failed importer may still need a retry when this file or an asset changes.
  if (!hasSourceImporter(state.pendingSources, file)) {
    discardStylesheet(state, file);
    state.trackedStylesheets.delete(file);
  }
}

export function beginSourceImports(
  state: VitePluginState,
  context: Rollup.PluginContext,
  id: string,
  hasImports: boolean
) {
  const pending = state.pendingSources.get(id);
  if (!hasImports && !pending && !state.sourceDependencies.has(id)) {
    return undefined;
  }
  const next = new Set<string>();
  const module = state.devServer?.environments.client?.moduleGraph.getModuleById(id);
  // The set identity versions this request before the first asynchronous resolution.
  state.pendingSources.set(id, next);
  state.transforms.set(context, { next, priorEdges: module?.importedModules, compiled: new Map() });
  for (const file of pending ?? []) {
    if (!state.devStylesheets.has(file)) {
      releaseStylesheet(state, file);
    }
  }
  return next;
}

export function assertCurrentSource(
  state: VitePluginState,
  context: Rollup.PluginContext,
  id: string,
  edges?: EnvironmentModuleNode['importedModules']
) {
  const change = state.transforms.get(context);
  if (change && state.pendingSources.get(id) !== change.next) {
    // A stale transform can overwrite Vite's graph after a newer request committed.
    if (edges && edges !== change.priorEdges) {
      state.retiredImportLists.add(edges);
    }
    context.error(`GSS importer was superseded: ${id}`);
  }
}

// Vite 7 and 8 share a context across hooks in one transform. The post hook runs
// after import analysis, while an error can still reject that exact JS response.
export function createDevImportPlugin(state: VitePluginState): Plugin {
  return {
    name: 'gss-l:dev-imports',
    apply: 'serve',
    enforce: 'post',
    transform: {
      order: 'post',
      async handler(_source, id) {
        const change = state.transforms.get(this);
        if (!change) {
          return;
        }
        for (const file of change.next) {
          const task = state.latest.get(file);
          if (task && !task.input) {
            await task.result;
          }
        }
        commitSourceImports(state, this, id, change);
      }
    }
  };
}

function canRetire(state: VitePluginState, dependency: string, importer: string) {
  if (hasSourceImporter(state.sourceDependencies, dependency, importer)) {
    return false;
  }
  const graph = state.devServer?.environments.client?.moduleGraph;
  const virtual = graph?.getModuleById(toVirtualGssId(dependency));
  for (const node of virtual?.importers ?? []) {
    // Vite 8 can list the virtual module as its own importer after a hot update.
    if (node === virtual || state.retiredImportLists.has(node.importedModules)) {
      continue;
    }
    if (!node.id || node.id === importer || !state.pendingSources.has(node.id)) {
      return false;
    }
  }
  return true;
}

function currentImports(
  state: VitePluginState,
  id: string,
  { next, priorEdges }: SourceChange,
  edges: EnvironmentModuleNode['importedModules'] | undefined
) {
  const previous = state.sourceDependencies.get(id) ?? new Set<string>();
  const retained = new Set(next);
  // Vite 7 skips updating its graph when the new JS has no imports at all.
  if (!next.size && priorEdges && edges === priorEdges) {
    state.retiredImportLists.add(priorEdges);
  } else {
    // A static import may have become a dynamic edge unseen by the adapter.
    for (const node of edges ?? []) {
      const file = node.id && fromVirtualGssId(node.id);
      if (file && previous.has(file)) {
        retained.add(file);
      }
    }
  }
  const retired = new Set(
    [...previous].filter((file) => !retained.has(file) && canRetire(state, file, id))
  );
  return { retained, retired };
}

function importSession(
  state: VitePluginState,
  compiled: Map<string, CompiledImport>,
  retired: Set<string>
) {
  // Only a single, current input can use the compiler's atomic replace directly.
  if (!retired.size && compiled.size === 1) {
    const [file, staged] = compiled.entries().next().value!;
    if (state.latest.get(file)?.input === staged.input) {
      return state.session;
    }
  }
  const session = createSession(state);
  for (const [file, input] of state.devStylesheets) {
    if (!retired.has(file) && !compiled.has(file)) {
      replace(session, file, input);
    }
  }
  return session;
}

function validateImport(
  state: VitePluginState,
  context: Rollup.PluginContext,
  session: GssCompilerSession,
  file: string,
  staged: CompiledImport
) {
  const input = state.latest.get(file)?.input;
  if (!input) {
    context.error(`GSS stylesheet changed during transform: ${file}`);
  }
  const result = replace(session, file, input);
  if (!result.committed) {
    reportDiagnostics(context, result.diagnostics, { id: file, source: input.source });
    context.error('GSS import compilation failed.');
  }
  if (
    input !== staged.input &&
    JSON.stringify(result.module?.scopeSchema) !== JSON.stringify(staged.schema)
  ) {
    context.error(`GSS stylesheet changed during transform: ${file}`);
  }
  staged.input = input;
}

function commitSourceImports(
  state: VitePluginState,
  context: Rollup.PluginContext,
  id: string,
  change: SourceChange
) {
  const { compiled } = change;
  const edges =
    state.devServer?.environments.client?.moduleGraph.getModuleById(id)?.importedModules;
  assertCurrentSource(state, context, id, edges);
  const { retained, retired } = currentImports(state, id, change, edges);
  const session = importSession(state, compiled, retired);
  for (const [file, staged] of compiled) {
    validateImport(state, context, session, file, staged);
  }
  state.session = session;
  state.pendingSources.delete(id);
  if (retained.size) {
    state.sourceDependencies.set(id, retained);
  } else {
    state.sourceDependencies.delete(id);
  }
  for (const file of retired) {
    releaseStylesheet(state, file);
  }
  let recovered = false;
  for (const [file, { input }] of compiled) {
    recovered = commitDevStylesheet(state, file, input) || recovered;
  }
  state.cssOwner?.publish(recovered);
}
