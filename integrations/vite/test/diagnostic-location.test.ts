import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  build,
  createServer,
  normalizePath,
  type Plugin,
  type Rollup,
  type ViteDevServer
} from 'vite';
import { react } from '@gss-l/react';
import WebSocket from 'ws';
import { gss } from '../src/index.js';
import { watchOptions } from './watch-options.js';

const roots: string[] = [];
const servers: ViteDevServer[] = [];
const sockets: WebSocket[] = [];
const watchers: Rollup.RollupWatcher[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) {
    socket.terminate();
  }
  await Promise.all(watchers.splice(0).map((watcher) => watcher.close()));
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(source: string, plugins: Plugin[] = [], listen = false) {
  const root = normalizePath(await realpath(await mkdtemp(join(tmpdir(), 'gss-diagnostic-'))));
  roots.push(root);
  const id = `${root}/Card.gss`;
  await writeFile(id, source);
  await writeFile(
    join(root, 'Card.tsx'),
    `import styles from './Card.gss'; export const Card = () => <div className={styles.card} />;`
  );
  const server = await createServer({
    root,
    configFile: false,
    plugins: [...plugins, gss({ adapter: react() })],
    server: {
      middlewareMode: !listen,
      host: '127.0.0.1',
      port: 0,
      ...(listen ? {} : { watch: null }),
      preTransformRequests: false
    },
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] }
  });
  servers.push(server);
  if (listen) {
    await server.listen();
  }
  return { root, id, server, container: server.environments.client.pluginContainer };
}

it('locates a cold JSX precompilation syntax error in physical CSS, not the active JSX sourcemap', async () => {
  const { server, id } = await fixture('.card {\n  color: red;\n  broken\n}', [
    {
      name: 'upstream-jsx-map',
      enforce: 'pre',
      transform(source, modId) {
        if (!modId.endsWith('.tsx')) {
          return;
        }
        return {
          code: source,
          map: {
            version: 3,
            sources: ['upstream.jsx'],
            sourcesContent: [source],
            names: [],
            mappings: 'AAAA;AACA;AACA;AACA'
          }
        };
      }
    }
  ]);
  await expect(server.transformRequest('/Card.tsx')).rejects.toMatchObject({
    id,
    plugin: 'gss-l',
    message: expect.stringContaining('[GSS1001]'),
    loc: { file: id, line: 3, column: 2 },
    frame: expect.stringContaining('3 |   broken')
  });
});

it.each(['\n', '\r\n'].flatMap((newline) => ['', '\uFEFF', '\uFFFE'].map((bom) => [newline, bom])))(
  'locates cold load syntax in original CSS (%j, %j)',
  async (newline, bom) => {
    const { id, container } = await fixture(
      `${bom}.valid { content: "😀"; }${newline}.bad { broken }`
    );
    const virtual = (await container.resolveId('./Card.gss', id))!.id;
    await expect(container.load(virtual)).rejects.toMatchObject({
      id,
      loc: { file: id, line: 2, column: 7 },
      frame: `1 | ${bom}.valid { content: "😀"; }\n2 | .bad { broken }\n  |        ^^^^^^`
    });
  }
);

const parseErrors = [
  ['broken', 'GSS1001', 0],
  ['@future { color: blue }', 'GSS1002', 0],
  ['font-family: "Brand ";', 'GSS1003', 'font-family: '.length]
] as const;

it.each(parseErrors)(
  'fails production builds with the original file, location and frame for %s',
  async (bad, code, offset) => {
    const { root, id } = await fixture(`.card {\n  color: red;\n  ${bad}\n}`);
    await expect(
      build({
        root,
        configFile: false,
        plugins: [gss({ adapter: react() })],
        logLevel: 'silent',
        build: { write: false, rollupOptions: { input: `${root}/Card.tsx` } }
      })
    ).rejects.toMatchObject({
      plugin: 'gss-l',
      pluginCode: code,
      loc: { file: id, line: 3, column: 2 + offset },
      frame: expect.stringContaining(`3 |   ${bad}`)
    });
  }
);

it('does not invent CSS locations for resource IO errors', async () => {
  const { server } = await fixture('.card { background: url(missing.svg); }');
  const error = await server.transformRequest('/Card.tsx').catch((err: unknown) => err);
  expect(error).toMatchObject({ message: expect.stringContaining('Cannot read GSS asset') });
  expect(error).not.toHaveProperty('loc');
  expect(error).not.toHaveProperty('frame');
});

it.each(parseErrors)(
  'reports %s over WebSocket, retains last good CSS and recovers',
  async (bad, code, offset) => {
    const { root, id, server, container } = await fixture('.card { color: red; }', [], true);
    await container.load((await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id);
    const previous = (await server.transformRequest('/@gss-l/central.css?direct'))!.code;
    const url = new URL(server.resolvedUrls!.local[0]!);
    url.protocol = 'ws:';
    url.searchParams.set('token', server.config.webSocketToken);
    const socket = new WebSocket(url, 'vite-hmr');
    sockets.push(socket);
    const messages: unknown[] = [];
    socket.on('message', (data) => messages.push(JSON.parse(data.toString())));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    await vi.waitFor(() => expect(server.watcher.getWatched()[root]).toContain('Card.gss'));
    await vi.waitFor(() =>
      expect(messages).toContainEqual(expect.objectContaining({ type: 'update' }))
    );
    messages.length = 0;
    await writeFile(id, `.card {\n ${bad}\n}`);
    await vi.waitFor(() =>
      expect(messages).toContainEqual({
        type: 'error',
        err: expect.objectContaining({
          id,
          message: expect.stringContaining(code),
          loc: { file: id, line: 2, column: 1 + offset },
          frame: expect.stringContaining(`2 |  ${bad}`)
        })
      })
    );
    expect((await server.transformRequest('/@gss-l/central.css?direct'))!.code).toBe(previous);
    messages.length = 0;
    await writeFile(id, '.card { color: red; }');
    await vi.waitFor(() =>
      expect(messages).toContainEqual(
        expect.objectContaining({
          type: 'update',
          updates: [expect.objectContaining({ type: 'css-update' })]
        })
      )
    );
    expect(messages).not.toContainEqual(expect.objectContaining({ type: 'full-reload' }));
    expect((await server.transformRequest('/@gss-l/central.css?direct'))!.code).toBe(previous);
  }
);

it('formats the failed read snapshot even if the file has already changed', async () => {
  let replaced = false;
  const { root, id, server, container } = await fixture('.card { color:red; }', [
    {
      name: 'replace-after-owned-read',
      hotUpdate: {
        order: 'pre',
        async handler(context) {
          if (this.environment.name !== 'client' || replaced) {
            return;
          }
          replaced = true;
          const source = await context.read();
          await writeFile(context.file, '.card { color: green; }');
          context.read = () => Promise.resolve(source);
        }
      }
    }
  ]);
  await container.load((await container.resolveId('./Card.gss', `${root}/entry.ts`))!.id);
  const send = vi.spyOn(server.environments.client.hot, 'send');
  await writeFile(id, '.card {\n color:red;\n broken\n}');
  server.watcher.emit('change', id);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        err: expect.objectContaining({
          loc: { file: id, line: 3, column: 1 },
          frame: expect.stringContaining('3 |  broken')
        })
      })
    )
  );
  expect(JSON.stringify(send.mock.calls)).not.toContain('green');
});

it('recovers an unchanged scope through CSS only without reloading its JS importer', async () => {
  const { root, id, server } = await fixture('.card { color:blue; }');
  await writeFile(
    `${root}/main.ts`,
    `import styles from './Card.gss'; document.body.className = styles.card;`
  );
  const entry = (await server.transformRequest('/main.ts'))!.code;
  const dependency = entry.match(/import ["']([^"']*\/@id\/[^"']+)["']/)![1]!;
  await server.transformRequest(dependency.replace('/@id/__x00__', '\0').replace('?import', ''));
  await server.transformRequest('/@gss-l/central.css?direct');
  const send = vi.spyOn(server.environments.client.hot, 'send');
  await writeFile(id, '.card { broken }');
  server.watcher.emit('change', id);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
  );
  send.mockClear();
  await writeFile(id, '.card { color:blue; }');
  server.watcher.emit('change', id);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'update' }))
  );
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'full-reload' }));
});

it.each(['.card { color:green; }', '.panel { color:blue; }'])(
  'still propagates changed scope to a JS importer (%j)',
  async (next) => {
    const { root, id, server } = await fixture('.card { color:blue; }');
    await writeFile(
      `${root}/main.ts`,
      `import styles from './Card.gss'; document.body.className = styles.card;`
    );
    await server.transformRequest('/main.ts');
    const send = vi.spyOn(server.environments.client.hot, 'send');
    await writeFile(id, next);
    server.watcher.emit('change', id);
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'full-reload' }))
    );
    if (next.includes('.panel')) {
      expect(await server.transformRequest('/Card.tsx')).toBeDefined();
    }
  }
);

it('reports an imported stylesheet deletion and preserves the delivered module through invalid and identical recreation', async () => {
  const { id, server } = await fixture('.card { color:red; }');
  await server.transformRequest('/Card.tsx');
  const virtual = [...server.environments.client.moduleGraph.idToModuleMap.values()].find(
    (module) => module.id?.endsWith('/Card.gss') && module.id.startsWith('\0')
  )!;
  const previousJs = (await server.transformRequest(virtual.url))!.code;
  const readCss = () => server.transformRequest('/@gss-l/central.css?direct');
  const css = (await readCss())!.code;
  const send = vi.spyOn(server.environments.client.hot, 'send');
  await rm(id);
  server.watcher.emit('unlink', id);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      type: 'error',
      err: expect.objectContaining({
        id,
        message: expect.stringContaining('missing')
      })
    })
  );
  expect((await readCss())!.code).toBe(css);
  expect((await server.transformRequest(virtual.url))!.code).toBe(previousJs);
  await writeFile(id, '.card { broken }');
  server.watcher.emit('add', id);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      type: 'error',
      err: expect.objectContaining({
        message: expect.stringContaining('GSS1001')
      })
    })
  );
  expect((await readCss())!.code).toBe(css);
  expect((await server.transformRequest(virtual.url))!.code).toBe(previousJs);
  await writeFile(id, '.card { color:red; }');
  server.watcher.emit('change', id);
  await vi.waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'update' }))
  );
  expect((await readCss())!.code).toBe(css);
  expect((await server.transformRequest(virtual.url))!.code).toBe(previousJs);
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'full-reload' }));
});

it('locates a failed cached production refresh and recovers on a later watch build', async () => {
  const { root, id } = await fixture('.card { future-paint: red; }');
  const watcher = await build({
    root,
    configFile: false,
    plugins: [gss({ adapter: react() })],
    logLevel: 'silent',
    build: {
      write: false,
      watch: watchOptions,
      rollupOptions: { input: `${root}/Card.tsx` }
    }
  });
  if (!('on' in watcher)) {
    throw new Error('Expected watcher.');
  }
  watchers.push(watcher);
  const nextBuild = () =>
    new Promise<void>((resolve, reject) => {
      const receive = (event: Rollup.RollupWatcherEvent) => {
        if (event.code !== 'BUNDLE_END' && event.code !== 'ERROR') {
          return;
        }
        watcher.off('event', receive);
        if (event.code === 'ERROR') {
          reject(event.error);
        } else {
          resolve();
        }
      };
      watcher.on('event', receive);
    });
  await nextBuild();
  const failure = expect(nextBuild()).rejects.toMatchObject({
    pluginCode: 'GSS1001',
    loc: { file: id, line: 2, column: 1 },
    frame: expect.stringContaining('2 |  broken')
  });
  await writeFile(id, '.card {\n broken\n}');
  await failure;
  const recovery = nextBuild();
  await writeFile(id, '.card { future-paint: green; }');
  await recovery;
}, 15000);

it('locates a dynamic style access error in the JSX snapshot received from the preceding plugin', async () => {
  const { root, server } = await fixture('.card { color: red }', [
    {
      name: 'insert-line-before-adapter',
      enforce: 'pre',
      transform(code, modId) {
        if (modId.endsWith('Card.tsx')) {
          return '// generated preamble\n' + code;
        }
      }
    }
  ]);
  const id = join(root, 'Card.tsx');
  const line = 'export const View = <div title="😀" className={styles[key]}/>;';
  await writeFile(
    id,
    ["import styles from './Card.gss';", 'const key = "card";', line].join('\r\n')
  );
  await expect(server.transformRequest('/Card.tsx')).rejects.toMatchObject({
    pluginCode: 'GSS2002',
    loc: { file: id, line: 4, column: line.indexOf('styles[key]') },
    frame: expect.stringContaining('4 | ' + line)
  });
});

it('surfaces same-element module mixing as a located warning in dev/build and inlines zero-runtime classes', async () => {
  const { root, server } = await fixture('.card { color: red; }');
  await writeFile(`${root}/Other.gss`, '.other { color: blue; }');
  const source = `import styles from './Card.gss';
import other from './Other.gss';
const React = { createElement: (_tag, props) => props };
export const classes = [styles.card, other.other];
export const Card = () => <div className={[styles.card, other.other].join(' ')} />;`;
  await writeFile(`${root}/Card.tsx`, source);
  const warn = vi.spyOn(server.config.logger, 'warn');
  const send = vi.spyOn(server.environments.client.hot, 'send');
  const transformed = await server.transformRequest('/Card.tsx');
  expect(transformed!.code).toContain('g-color-red-');
  expect(transformed!.code).not.toContain('.$class');
  expect(warn.mock.calls.some(([message]) => message.includes('[GSS2107]'))).toBe(true);
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  const runtime = await server.ssrLoadModule('/Card.tsx');
  expect(runtime.classes.every((value: string) => value.length > 0)).toBe(true);
  expect(runtime.Card().className).toBe(runtime.classes.join(' '));

  const warnings: Rollup.RollupLog[] = [];
  const output = await build({
    root,
    configFile: false,
    plugins: [gss({ adapter: react() })],
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: `${root}/Card.tsx`,
        preserveEntrySignatures: 'strict',
        onwarn(warning) {
          warnings.push(warning);
        }
      }
    }
  });
  const mixing = warnings.filter(({ message }) => message.includes('[GSS2107]'));
  expect(mixing).toHaveLength(1);
  expect(mixing[0]).toMatchObject({
    id: `${root}/Card.tsx`,
    pluginCode: 'GSS2107',
    severity: 'warning',
    loc: { file: `${root}/Card.tsx`, line: 5, column: 31 },
    frame: expect.stringContaining("className={[styles.card, other.other].join(' ')}")
  });
  if (Array.isArray(output) || !('output' in output)) {
    throw new Error('Expected one build output.');
  }
  const chunk = output.output.find((item) => item.type === 'chunk')!;
  if (chunk.type !== 'chunk') {
    throw new Error('Expected JS output.');
  }
  expect(chunk.code).not.toContain('$class');
  const built = await import(
    `data:text/javascript;base64,${Buffer.from(chunk.code).toString('base64')}`
  );
  expect(built.classes).toEqual(runtime.classes.map((name: string) => `g${name.slice(-8)}`));
  expect(built.Card().className).toBe(built.classes.join(' '));
  expect(
    output.output.some((item) => item.type === 'asset' && item.fileName.endsWith('.css'))
  ).toBe(true);
});
