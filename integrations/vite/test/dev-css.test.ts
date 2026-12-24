import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  build,
  createServer,
  normalizePath,
  type InlineConfig,
  type Plugin,
  type ViteDevServer
} from 'vite';
import { react } from '@gss-l/react';
import { gss } from '../src/index.js';
import WebSocket from 'ws';
import { Features } from 'lightningcss';

const servers: ViteDevServer[] = [];
const roots: string[] = [];
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) {
    socket.terminate();
  }
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(
  base = '/',
  observers: Plugin[] = [],
  listen = false,
  linkedRoot = false,
  css?: InlineConfig['css']
) {
  const root = normalizePath(await realpath(await mkdtemp(join(tmpdir(), 'gss-dev-css-'))));
  roots.push(root);
  await writeFile(join(root, 'Card.gss'), '.card { color: red; }');
  const configRoot = linkedRoot ? `${root}-linked` : root;
  if (linkedRoot) {
    await symlink(root, configRoot);
    roots.push(configRoot);
  }
  const server = await createServer({
    root: configRoot,
    base,
    configFile: false,
    plugins: [...observers, gss({ adapter: react() })],
    server: {
      middlewareMode: !listen,
      host: '127.0.0.1',
      port: 0,
      watch: null,
      preTransformRequests: false,
      // Vite's own FS allowlist must permit the canonical target of an explicit symlink root.
      ...(linkedRoot ? { fs: { allow: [root] } } : {})
    },
    appType: 'mpa',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] },
    ...(css ? { css } : {})
  });
  servers.push(server);
  if (listen) {
    await server.listen();
  }
  const container = server.environments.client.pluginContainer;
  return { root, server, container };
}

it('serves the entire committed snapshot as a Vite virtual CSS module', async () => {
  const { root, server, container } = await fixture();
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await container.load(id);
  await writeFile(join(root, 'Other.gss'), '.other { display: flex; }');
  const otherId = (await container.resolveId('./Other.gss', `${root}/entry.ts`))!.id;
  await container.load(otherId);
  const result = await server.transformRequest('/@gss-l/central.css?direct');
  expect(result?.code).toContain('color: red;');
  expect(result?.code).toContain('display: flex;');
  expect(result?.code).not.toContain('__vite__updateStyle');
});

it('uses the resolved Lightning CSS transform target in a development session', async () => {
  const { root, server, container } = await fixture('/', [], false, false, {
    transformer: 'lightningcss',
    lightningcss: { targets: { safari: 6 << 16 } }
  });
  await writeFile(join(root, 'Card.gss'), '.card { display: flex; }');
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await container.load(id);
  const css = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(css).toContain('display: -webkit-box;');
  expect(css).toContain('display: -webkit-flex;');
  expect(css).toContain('display: flex;');
});

it('retains target-expanded preserved fallback and bound Asset in a dev snapshot', async () => {
  const { root, server, container } = await fixture('/', [], false, false, {
    transformer: 'lightningcss',
    lightningcss: { targets: { safari: 6 << 16 } }
  });
  await writeFile(
    join(root, 'Card.gss'),
    '.card { flex-direction: column; background-image: url("./icon.svg"); }'
  );
  await writeFile(join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await container.load(id);
  const css = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(css).toContain('-webkit-flex-direction: column;');
  expect(css).toContain('flex-direction: column;');
  expect(css).toMatch(/background-image: url\("[^";]*icon\.svg\?[^";]+"\)/);
});

it('replaces target fallback and Asset contributions together after a dev source change', async () => {
  const { root, server, container } = await fixture('/', [], false, false, {
    transformer: 'lightningcss',
    lightningcss: { targets: { safari: 6 << 16 } }
  });
  await writeFile(
    join(root, 'Card.gss'),
    '.card { flex-direction: column; background-image: url("./icon.svg"); }'
  );
  await writeFile(join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await container.load(id);
  const before = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(before).toContain('-webkit-flex-direction: column;');
  expect(before).toContain('icon.svg');

  const send = vi.spyOn(server.environments.client.hot, 'send');
  await writeFile(join(root, 'Card.gss'), '.card { color: blue; }');
  server.watcher.emit('change', `${root}/Card.gss`);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update',
        updates: [expect.objectContaining({ type: 'css-update' })]
      })
    )
  );
  const current = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(current).toContain('color: #00f;');
  expect(current).not.toContain('flex-direction');
  expect(current).not.toContain('icon.svg');
});

it('deletes and recreates target fallback Assets without stale dev CSS', async () => {
  const { root, server, container } = await fixture('/', [], false, false, {
    transformer: 'lightningcss',
    lightningcss: { targets: { safari: 6 << 16 } }
  });
  const source = '.card { flex-direction: column; background-image: url("./icon.svg"); }';
  await writeFile(join(root, 'Card.gss'), source);
  await writeFile(join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await container.load(id);
  expect((await server.transformRequest('/@gss-l/central.css?direct'))?.code).toContain(
    'flex-direction'
  );

  const send = vi.spyOn(server.environments.client.hot, 'send');
  await rm(join(root, 'Card.gss'));
  server.watcher.emit('unlink', `${root}/Card.gss`);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update',
        updates: [expect.objectContaining({ type: 'css-update' })]
      })
    )
  );
  expect((await server.transformRequest('/@gss-l/central.css?direct'))?.code.trim()).toBe('');

  send.mockClear();
  await writeFile(join(root, 'Card.gss'), source);
  server.watcher.emit('add', `${root}/Card.gss`);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update',
        updates: [expect.objectContaining({ type: 'css-update' })]
      })
    )
  );
  const restored = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(restored).toContain('-webkit-flex-direction: column;');
  expect(restored).toContain('icon.svg');
});

it('fails closed when Vite Lightning CSS feature overrides cannot be mirrored', async () => {
  const { root, container } = await fixture('/', [], false, false, {
    transformer: 'lightningcss',
    lightningcss: { targets: { safari: 6 << 16 }, exclude: Features.VendorPrefixes }
  });
  await writeFile(join(root, 'Card.gss'), '.card { display: flex; }');
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await expect(container.load(id)).rejects.toThrow(/GSS cannot follow Vite CSS targets.*feature/);
});

it('invalidates an early empty CSS response when a stylesheet is discovered later', async () => {
  const { root, server, container } = await fixture();
  expect((await server.transformRequest('/@gss-l/central.css?direct'))?.code).toBe('');
  const send = vi.spyOn(server.environments.client.hot, 'send');
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await container.load(id);
  expect((await server.transformRequest('/@gss-l/central.css?direct'))?.code).toContain(
    'color: red;'
  );
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'update',
      updates: [expect.objectContaining({ type: 'css-update', path: '/@gss-l/central.css' })]
    })
  );
  const count = send.mock.calls.length;
  await container.load(id);
  expect(send.mock.calls).toHaveLength(count);
});

it('replaces the full CSS snapshot and revalidates source importers after a file update', async () => {
  const { root, server } = await fixture();
  await writeFile(
    join(root, 'Card.tsx'),
    `import styles from './Card.gss'; export const Card = () => <div className={styles.card} />;`
  );
  await server.transformRequest('/Card.tsx');
  await server.transformRequest('/@gss-l/central.css?direct');
  const send = vi.spyOn(server.environments.client.hot, 'send');
  await writeFile(join(root, 'Card.gss'), '.panel { color: blue; }');
  server.watcher.emit('change', `${root}/Card.gss`);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update',
        updates: [expect.objectContaining({ type: 'css-update' })]
      })
    )
  );
  const css = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(css).toContain('color: blue;');
  expect(css).not.toContain('color: red;');
  expect((await server.transformRequest('/Card.tsx'))?.code).toContain('className: ""');
});

it('reclaims CSS only after the last importer successfully drops it', async () => {
  const { root, server } = await fixture();
  const withStyle = `import styles from './Card.gss'; export const View = () => <p className={styles.card}/>;`;
  async function edit(name: string, source: string) {
    const file = join(root, name);
    await writeFile(file, source);
    server.moduleGraph.onFileChange(file);
    return server.transformRequest('/' + name);
  }
  const css = async () => (await server.transformRequest('/@gss-l/central.css?direct'))!.code;
  const plain = 'export const View = () => <p/>;';
  await edit('A.tsx', withStyle);
  await edit('B.tsx', withStyle);
  const before = await css();
  expect(before).toContain('color: red;');
  await edit('A.tsx', plain);
  expect(await css()).toBe(before);
  await expect(edit('B.tsx', `import './nonexistent.js'; ${plain}`)).rejects.toThrow(/nonexistent/);
  expect(await css()).toBe(before);
  await edit('B.tsx', plain);
  await vi.waitFor(async () => expect(await css()).toBe(''));
  await edit('A.tsx', withStyle);
  expect(await css()).toBe(before);
});

it('drops the renamed stylesheet after its last consumer switches even if its virtual module imports itself', async () => {
  const { root, server } = await fixture('/', [
    {
      // Reproduce the self edge observed in the Vite 8 React dev graph on the workspace Vite 7.
      name: 'virtual-self-import',
      transform(code, id) {
        if (id.startsWith('\0gss-l:') && id.endsWith('/Card.gss')) {
          return code + "\nimport '/Card.gss';";
        }
      }
    }
  ]);
  const view = (name: string) =>
    `import styles from './${name}.gss'; export const View = () => <p className={styles.card}/>;`;
  const edit = async (file: string, name: string) => {
    await writeFile(join(root, file), view(name));
    server.moduleGraph.onFileChange(join(root, file));
    await server.transformRequest('/' + file);
  };
  const css = async () => (await server.transformRequest('/@gss-l/central.css?direct'))!.code;
  await edit('A.tsx', 'Card');
  await edit('B.tsx', 'Card');
  const virtualId = '\0gss-l:' + join(root, 'Card.gss');
  await server.transformRequest(virtualId);
  const virtual = server.environments.client.moduleGraph.getModuleById(virtualId)!;
  expect(virtual.importers.has(virtual)).toBe(true);
  await writeFile(join(root, 'New.gss'), '.card {color: blue}');
  await edit('A.tsx', 'New');
  expect(await css()).toContain('color: red;');
  await edit('B.tsx', 'New');
  await vi.waitFor(async () => {
    const latest = await css();
    expect(latest).toContain('color: blue;');
    expect(latest).not.toContain('color: red;');
  });
});

async function motionFixture(plugins: Plugin[] = []) {
  const { root, server } = await fixture('/', plugins);
  for (const [name, value] of [
    ['Card', '0.2'],
    ['New', '0.8']
  ] as const) {
    await writeFile(join(root, `${name}.gss`), `@keyframes fade { to { opacity: ${value} } }`);
  }
  const edit = async (file: string, source: string) => {
    await writeFile(join(root, file), source);
    server.moduleGraph.onFileChange(join(root, file));
    return server.transformRequest('/' + file);
  };
  const css = async () => (await server.transformRequest('/@gss-l/central.css?direct'))!.code;
  const card = `import './Card.gss';`;
  const next = `import './New.gss';`;
  await edit('A.ts', card);
  const before = await css();
  expect(before).toContain('opacity: 0.2');
  return { root, server, edit, css, card, next, before };
}

it.each(['resolve', 'transform'])('ignores an importer superseded during %s', async (stage) => {
  let resume!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const { edit, css, card, next, before } = await motionFixture([
    {
      name: 'slow-import',
      enforce: 'pre',
      async resolveId(source) {
        if (stage === 'resolve' && source === './New.gss') {
          entered();
          await gate;
        }
      }
    },
    {
      name: 'slow-consumer',
      async transform(source, id) {
        if (stage === 'transform' && id.endsWith('/B.ts') && source.includes('Card.gss')) {
          entered();
          await gate;
        }
      }
    }
  ]);
  const slow = stage === 'resolve' ? edit('A.ts', next) : edit('B.ts', card);
  await waiting;
  if (stage === 'resolve') {
    await edit('A.ts', card);
  } else {
    await edit('B.ts', 'export {};');
  }
  resume();
  await expect(slow).rejects.toThrow(/superseded/);
  expect(await css()).toBe(before);
  await edit('A.ts', next);
  expect(await css()).toContain('opacity: 0.8');
});

it.each([false, true])(
  'retains only live ownership after a failed pair of imports (retry: %s)',
  async (retry) => {
    const { server, root, edit, css, card, next } = await motionFixture();
    await expect(edit('B.ts', card + next)).rejects.toThrow(/GSS1301/);
    if (!retry) {
      await edit('B.ts', 'export {};');
    }
    await edit('A.ts', next);
    expect(await css()).toContain('opacity: 0.8');
    if (retry) {
      const file = join(root, 'Card.gss');
      await writeFile(file, '@keyframes slide { to { opacity: 0.6 } }');
      server.watcher.emit('change', file);
      await vi.waitFor(async () => expect(await css()).toContain('@keyframes slide'));
    }
  }
);

it('rechecks ownership when another importer joins during a switch', async () => {
  let switching = false;
  const { edit, css, card, next, before } = await motionFixture([
    {
      name: 'concurrent-consumer',
      transform(_source, id) {
        if (switching && id.endsWith('/A.ts')) {
          return edit('B.ts', card).then(() => null);
        }
      }
    }
  ]);
  switching = true;
  await expect(edit('A.ts', next)).rejects.toThrow(/GSS1301/);
  expect(await css()).toBe(before);
});

it('does not publish partial imports or count a failed consumer as an owner', async () => {
  const { root, edit, css, card, next, before } = await motionFixture();
  await writeFile(join(root, 'Extra.gss'), '.extra { color: green }');
  await writeFile(join(root, 'Broken.gss'), '.broken {');
  await expect(
    edit('B.ts', `import './Extra.gss'; import './Broken.gss'; ${card}`)
  ).rejects.toThrow(/GSS1001/);
  expect(await css()).toBe(before);
  await edit('A.ts', next);
  expect(await css()).toContain('opacity: 0.8');
});

it('keeps a dynamic import edge when replacing a static reference', async () => {
  const { edit, css, next, before } = await motionFixture();
  await edit('A.ts', `export const lazy = () => import('./Card.gss');`);
  expect(await css()).toBe(before);
  await expect(edit('B.ts', next)).rejects.toThrow(/GSS1301/);
  await edit('A.ts', 'export {};');
  await edit('B.ts', next);
  expect(await css()).toContain('opacity: 0.8');
});

it('retries a failed switch when only the incoming stylesheet is repaired', async () => {
  const { server, root, edit, css, next, before } = await motionFixture();
  const file = join(root, 'New.gss');
  await writeFile(file, '.broken {');
  await expect(edit('B.ts', next)).rejects.toThrow(/GSS1001/);
  await expect(edit('A.ts', next)).rejects.toThrow(/GSS1001/);
  expect(await css()).toBe(before);
  await writeFile(file, '@keyframes fade { to { opacity: 0.8 } }');
  server.watcher.emit('change', file);
  await vi.waitFor(async () => expect(await css()).toContain('opacity: 0.8'));
});

it.each([false, true])(
  'moves a keyframe name only on a successful last-importer switch (preload: %s)',
  async (preTransformRequests) => {
    const { root, server, edit, css, card, next, before } = await motionFixture([
      {
        name: 'preload-config',
        config: () => ({ server: { preTransformRequests } })
      }
    ]);
    await edit('B.ts', card);
    await expect(edit('A.ts', next)).rejects.toThrow(/GSS1301/);
    expect(await css()).toBe(before);
    await edit('B.ts', 'export {};');
    await writeFile(join(root, 'More.gss'), '.more { color: green }');
    await expect(
      edit('A.ts', `${next} import './More.gss'; import './missing.js';`)
    ).rejects.toThrow(/missing/);
    await server.transformRequest('\0gss-l:' + join(root, 'More.gss'));
    expect(await css()).toBe(before);
    await writeFile(join(root, 'More.gss'), '@keyframes fade {}');
    await expect(edit('A.ts', `${next} import './More.gss';`)).rejects.toThrow(
      /GSS1301[^\n]*(More.gss.*New.gss|New.gss.*More.gss)/
    );
    expect(await css()).toBe(before);
    await edit('A.ts', next);
    await vi.waitFor(async () => {
      const updated = await css();
      expect(updated).toContain('opacity: 0.8');
      expect(updated).not.toContain('opacity: 0.2');
    });
  }
);

it('invalidates deleted stylesheets, reclaims resources and recovers on recreation', async () => {
  const { root, server, container } = await fixture();
  await writeFile(
    join(root, 'Card.gss'),
    '.card { color: red; animation-name: spin; } @keyframes spin { to { opacity: 0; } }'
  );
  await writeFile(join(root, 'Other.gss'), '.other { color: red; }');
  for (const name of ['Card', 'Other']) {
    await container.load((await container.resolveId(`./${name}.gss`, `${root}/entry.ts`))!.id);
  }
  expect((await server.transformRequest('/@gss-l/central.css?direct'))?.code).toContain(
    '@keyframes'
  );
  const send = vi.spyOn(server.environments.client.hot, 'send');
  await rm(join(root, 'Card.gss'));
  server.watcher.emit('unlink', `${root}/Card.gss`);
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  const css = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(css).toContain('color: red;');
  expect(css).not.toMatch(/@keyframes|animation-name/);
  send.mockClear();
  await writeFile(join(root, 'Card.gss'), '.card { color: blue; }');
  server.watcher.emit('add', `${root}/Card.gss`);
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  expect((await server.transformRequest('/@gss-l/central.css?direct'))?.code).toContain(
    'color: blue;'
  );
});

it.each(['replace', 'delete'])(
  'does not let a slow old file read undo a newer %s',
  async (action) => {
    let release: (() => void) | undefined;
    let intercepted = false;
    let completed = 0;
    const { root, server, container } = await fixture('/', [
      {
        name: 'delayed-filesystem-read',
        hotUpdate: {
          order: 'pre',
          async handler(context) {
            if (this.environment.name !== 'client' || intercepted) {
              return;
            }
            intercepted = true;
            const source = await context.read();
            context.read = () =>
              new Promise<string>((resolve) => {
                release = () => resolve(source);
              });
          }
        }
      },
      {
        name: 'observe-completion',
        hotUpdate: {
          order: 'post',
          handler() {
            if (this.environment.name === 'client') {
              completed += 1;
            }
          }
        }
      }
    ]);
    await container.load((await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id);
    await server.transformRequest('/@gss-l/central.css?direct');
    await writeFile(join(root, 'Card.gss'), '.card { color: blue; }');
    server.watcher.emit('change', `${root}/Card.gss`);
    await vi.waitFor(() => expect(release).toBeDefined());
    if (action === 'delete') {
      await rm(join(root, 'Card.gss'));
      server.watcher.emit('unlink', `${root}/Card.gss`);
    } else {
      await writeFile(join(root, 'Card.gss'), '.card { color: green; }');
      server.watcher.emit('change', `${root}/Card.gss`);
    }
    await vi.waitFor(() => expect(completed).toBe(1));
    const current = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
    if (action === 'delete') {
      expect(current).toBe('');
    } else {
      expect(current).toContain('color: green;');
    }
    release!();
    await vi.waitFor(() => expect(completed).toBe(2));
    const css = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
    expect(css).toBe(current);
    expect(css).not.toContain('color: blue;');
  }
);

it('resynchronizes a late HMR connection after CSS was initially served empty', async () => {
  const { root, server, container } = await fixture('/app/', [], true);
  const origin = server.resolvedUrls!.local[0]!;
  const cssUrl = new URL('@gss-l/central.css', origin);
  const initial = await fetch(cssUrl, { headers: { accept: 'text/css' } });
  expect(initial.headers.get('content-type')).toContain('text/css');
  expect(await initial.text()).toBe('');
  await container.load((await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id);
  const wsUrl = new URL(origin);
  wsUrl.protocol = 'ws:';
  wsUrl.searchParams.set('token', server.config.webSocketToken);
  const socket = new WebSocket(wsUrl, 'vite-hmr');
  sockets.push(socket);
  const messages: unknown[] = [];
  socket.on('message', (data) => messages.push(JSON.parse(data.toString())));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  await vi.waitFor(() =>
    expect(messages).toContainEqual(
      expect.objectContaining({
        type: 'update',
        updates: [expect.objectContaining({ type: 'css-update', path: '/@gss-l/central.css' })]
      })
    )
  );
  expect(await (await fetch(cssUrl, { headers: { accept: 'text/css' } })).text()).toContain(
    'color: red;'
  );
});

it('retains last-known-good CSS on hard diagnostics and recovers with preserved warnings', async () => {
  const { root, server, container } = await fixture();
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await container.load(id);
  const previous = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  const send = vi.spyOn(server.environments.client.hot, 'send');
  await writeFile(join(root, 'Card.gss'), '.card {');
  server.watcher.emit('change', `${root}/Card.gss`);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
  );
  expect((await server.transformRequest('/@gss-l/central.css?direct'))?.code).toBe(previous);
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'update' }));
  await expect(container.load(id)).rejects.toThrow();
  send.mockClear();
  await writeFile(join(root, 'Card.gss'), '.card { future-paint: red; color: blue; }');
  server.watcher.emit('change', `${root}/Card.gss`);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'update' }))
  );
  const current = (await server.transformRequest('/@gss-l/central.css?direct'))?.code;
  expect(current).toContain('future-paint: red;');
  expect(current).toContain('color: blue;');
  expect(current).not.toContain('color: red;');
});

it('does not confuse comments or script text with an existing stylesheet owner', async () => {
  const { server } = await fixture();
  const fakeLink = '<link rel="stylesheet" href="/@gss-l/central.css">';
  const html = `<!doctype html><html><head><!-- ${fakeLink} --><script>const fake = '${fakeLink}';</script></head></html>`;
  const result = await server.transformIndexHtml('/index.html', html);
  expect(result.match(/data-gss-dev/g)).toHaveLength(1);
  const existing = await server.transformIndexHtml(
    '/index.html',
    `<html><head><link rel='stylesheet' href='/@gss-l/central.css?t=1'></head></html>`
  );
  expect(existing).not.toMatch(/data-gss-dev|atom-handoff\.js/);
});

it('keeps HMR source responses transformed and their virtual dependency URLs cache-busted', async () => {
  const { root, server } = await fixture(
    '/app/',
    [
      {
        name: 'default-pre-transform',
        config: () => ({ server: { preTransformRequests: true } })
      }
    ],
    true,
    true
  );
  await writeFile(
    join(root, 'entry.ts'),
    `import styles from './Card.gss'; document.body.className = styles.card; if (import.meta.hot) import.meta.hot.accept();`
  );
  const origin = server.resolvedUrls!.local[0]!;
  const initial = await (await fetch(new URL('entry.ts', origin))).text();
  expect(initial).toContain('__vite__createHotContext');
  const dependencyUrl = initial.match(/import ["']([^"']*\/@id\/[^"']+)["']/)?.[1];
  expect(dependencyUrl).toBeDefined();
  await fetch(new URL(dependencyUrl!, origin));
  const send = vi.spyOn(server.environments.client.hot, 'send');
  await writeFile(join(root, 'Card.gss'), '.card { color: blue; }');
  server.watcher.emit('change', `${root}/Card.gss`);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update',
        updates: expect.arrayContaining([expect.objectContaining({ type: 'js-update' })])
      })
    )
  );
  const updated = await (await fetch(new URL(`entry.ts?t=${Date.now()}`, origin))).text();
  expect(updated).toContain('__vite__createHotContext');
  expect(updated).toContain('/@id/__x00__gss-l:');
  expect(updated).toMatch(/Card\.gss\?[^"']*t=/);
});

it('does not bypass Vite filesystem denial through a virtual stylesheet id', async () => {
  const { root, container } = await fixture('/', [
    {
      name: 'deny-card',
      config: () => ({ server: { fs: { deny: ['**/Card.gss'] } } })
    }
  ]);
  const id = (await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id;
  await expect(container.load(id)).rejects.toThrow(/Vite.*file access/);
});

it('never injects the dev stylesheet URL into production HTML', async () => {
  const { root } = await fixture();
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><html><head></head><body><script type="module" src="/entry.ts"></script></body></html>'
  );
  await writeFile(
    join(root, 'entry.ts'),
    `import styles from './Card.gss'; document.body.className = styles.card;`
  );
  const result = await build({
    root,
    configFile: false,
    plugins: [gss({ adapter: react() })],
    logLevel: 'silent',
    build: { write: false }
  });
  if (Array.isArray(result) || !('output' in result)) {
    throw new Error('Expected one bundle.');
  }
  const html = result.output.find((entry) => entry.fileName === 'index.html');
  if (html?.type !== 'asset') {
    throw new Error('Expected HTML asset.');
  }
  expect(String(html.source)).not.toMatch(/@gss-l\/central.css|data-gss-dev|atom-handoff\.js/);
});

it('injects one shared, base-aware stylesheet link into every dev HTML entry', async () => {
  const { server } = await fixture('/app/');
  const html = '<!doctype html><html><head></head><body></body></html>';
  for (const path of ['/index.html', '/nested/other.html']) {
    const transformed = await server.transformIndexHtml(path, html);
    expect(transformed).toContain('href="/app/@gss-l/central.css"');
    const repeated = await server.transformIndexHtml(path, transformed);
    expect(repeated.match(/href="\/app\/@gss-l\/central.css"/g)).toHaveLength(1);
  }
});

it('serves the dev stylesheet without a handoff client when Vite HMR is disabled', async () => {
  const { server } = await fixture('/', [
    { name: 'no-hmr', config: () => ({ server: { hmr: false } }) }
  ]);
  const html = await server.transformIndexHtml('/index.html', '<html><head></head></html>');
  expect(html).toContain('data-gss-dev');
  expect(html).not.toContain('atom-handoff.js');
});

it('rebinds class versions when a media tie reverses and restores the original snapshot', async () => {
  const { root, server } = await fixture();
  const small = '@media (min-width:640px){.card{color:red}}';
  const large = '@media (min-width:1024px){.card{color:blue}}';
  await writeFile(
    join(root, 'Card.tsx'),
    `import styles from './Card.gss'; export const Card = () => <div className={styles.card} />;`
  );
  await writeFile(join(root, 'Card.gss'), small + large);
  const read = async () => ({
    code: (await server.transformRequest('/Card.tsx'))!.code,
    css: (await server.transformRequest('/@gss-l/central.css?direct'))!.code
  });
  const initial = await read();
  const send = vi.spyOn(server.environments.client.hot, 'send');
  const edit = async (source: string) => {
    send.mockClear();
    await writeFile(join(root, 'Card.gss'), source);
    server.watcher.emit('change', `${root}/Card.gss`);
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'update',
          updates: [expect.objectContaining({ type: 'css-update' })]
        })
      )
    );
    return read();
  };
  const reversed = await edit(large + small);
  expect(reversed.css.match(/color: (?:red|blue);/g)).toEqual(['color: blue;', 'color: red;']);
  const classList = (code: string) => /className: "([^"]+)"/.exec(code)![1]!.split(' ').sort();
  expect(classList(reversed.code)).not.toEqual(classList(initial.code));
  for (const name of classList(reversed.code)) {
    expect(reversed.css).toContain('.' + name + ' {');
  }
  const restored = await edit(small + large);
  expect(restored.css).toBe(initial.css);
  expect(classList(restored.code)).toEqual(classList(initial.code));
});
