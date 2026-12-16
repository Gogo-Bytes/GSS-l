import type { FinalizedGssSnapshot } from '@gss-l/compiler';
import type { UpdatePayload, ViteDevServer, WebSocket } from 'vite';
import { CENTRAL_CSS_URL, LINKED_CSS_URL, resolveCentralCssId } from './virtual-id.js';

/** One stylesheet owner, refreshed through Vite's native link/CSS HMR transport. */
export function createDevCssOwner(server: ViteDevServer, readSnapshot: () => FinalizedGssSnapshot) {
  let previous = readSnapshot();
  let timestamp = 0;
  const { moduleGraph, hot } = server.environments.client!;

  function refresh(synchronizeOnly = false): UpdatePayload | undefined {
    timestamp = Math.max(Date.now(), timestamp + 1);
    const paths = new Set<string>();
    for (const [id, module] of moduleGraph.idToModuleMap) {
      if (!resolveCentralCssId(id)) {
        continue;
      }
      moduleGraph.invalidateModule(module, new Set(), timestamp, true);
      if (module.type !== 'css') {
        continue;
      }
      const linked = id.split('?')[0] === resolveCentralCssId(LINKED_CSS_URL);
      if (!synchronizeOnly || !linked) {
        paths.add(linked ? LINKED_CSS_URL : CENTRAL_CSS_URL);
      }
    }
    if (paths.size === 0 || server.config.server.hmr === false) {
      return undefined;
    }
    return {
      type: 'update',
      updates: [...paths].map((path) => ({
        type: 'css-update',
        path,
        acceptedPath: path,
        timestamp
      }))
    };
  }

  function synchronize(socket: Pick<WebSocket, 'send'>) {
    const payload = refresh(true);
    if (payload) {
      socket.send(JSON.stringify(payload));
    }
  }
  server.ws.on('connection', synchronize);

  return {
    publish(recovered = false) {
      const next = readSnapshot();
      const prior = previous;
      previous = next;
      const unchanged = prior.css === next.css;
      if (unchanged && !recovered) {
        return;
      }
      const payload = refresh();
      if (payload) {
        hot.send(payload);
      }
    },
    dispose() {
      server.ws.off('connection', synchronize);
    }
  };
}
