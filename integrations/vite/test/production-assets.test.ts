import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { build, normalizePath, type InlineConfig, type Rollup } from 'vite';
import { react } from '@gss-l/react';
import { gss } from '../src/index.js';
import { watchOptions } from './watch-options.js';

const roots: string[] = [];
const watchers: Rollup.RollupWatcher[] = [];
afterEach(async () => {
  await Promise.all(watchers.splice(0).map((watcher) => watcher.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(files: Record<string, string> = {}) {
  const root = normalizePath(await realpath(await mkdtemp(join(tmpdir(), 'gss-assets-'))));
  roots.push(root);
  for (const [name, source] of Object.entries({
    'index.html':
      '<html><head></head><body><script type="module" src="/main.ts"></script></body></html>',
    'main.ts': `import styles from './Card.gss'; document.body.className = styles.card;`,
    'Card.gss': '.card { background-image: url(./icon.svg); }',
    'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    ...files
  })) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), source);
  }
  return root;
}

async function bundle(root: string, config: InlineConfig = {}): Promise<Rollup.RollupOutput> {
  const result = await build({
    root,
    configFile: false,
    plugins: [gss({ adapter: react() })],
    logLevel: 'silent',
    ...config,
    build: { write: false, minify: false, ...config.build }
  });
  if (Array.isArray(result) || !('output' in result)) {
    throw new Error('Expected one bundle.');
  }
  return result;
}

function asset(output: Rollup.RollupOutput, name: string): string {
  const entry = output.output.find((item) => item.fileName === name);
  if (entry?.type !== 'asset') {
    throw new Error(`Missing asset ${name}.`);
  }
  return typeof entry.source === 'string' ? entry.source : new TextDecoder().decode(entry.source);
}

it('emits distinct local resources for same-spelling URLs in different source directories without inlining', async () => {
  const root = await fixture({
    'main.ts': `import a from './a/Card.gss'; import b from './b/Card.gss'; document.body.className = a.card + b.card;`,
    'a/Card.gss': '.card { background-image: url(./icon.svg); }',
    'b/Card.gss': '.card { background-image: url(./icon.svg); }',
    'a/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="red"/></svg>',
    'b/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="blue"/></svg>'
  });
  const output = await bundle(root, { build: { assetsInlineLimit: 1000000 } });
  const images = output.output.filter((entry) => entry.fileName.endsWith('.svg'));
  expect(images).toHaveLength(2);
  const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
  expect(manifest.compiler.rules).toHaveLength(2);
  const css = asset(output, manifest.cssAsset);
  for (const image of images) {
    expect(css).toContain(`url("/${image.fileName}")`);
  }
  expect(css).not.toContain('data:');
});

it.each(['image-set', '-webkit-image-set'])(
  'ships a quoted %s candidate from the stylesheet directory at its deployment URL',
  async (imageSet) => {
    const icon = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
    const root = await fixture({
      'main.ts': `import styles from './styles/Card.gss'; document.body.className = styles.card;`,
      'styles/Card.gss': `.card { background-image: ${imageSet}("./icon.svg?v=1#shape" 1x type("image/svg+xml")); }`,
      'styles/icon.svg': icon
    });
    const output = await bundle(root, { base: '/app/' });
    const images = output.output.filter((entry) => entry.fileName.endsWith('.svg'));
    expect(images).toHaveLength(1);
    const name = images[0]!.fileName;
    expect(asset(output, name)).toBe(icon);
    const css = asset(output, JSON.parse(asset(output, 'gss-manifest.json')).cssAsset);
    expect(css).toContain(`image-set(url("/app/${name}?v=1#shape") 1x type("image/svg+xml"))`);
  }
);

it('emits escaped static URLs without manufacturing a file dependency from a bad-url token', async () => {
  const root = await fixture({
    'Card.gss': String.raw`.card { background-image: u\72l(./icon.svg) }
    .missing { background-image: url(./not a file.svg) }`
  });
  const output = await bundle(root, { build: { cssMinify: false } });
  const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
  const images = output.output.filter((item) => item.fileName.endsWith('.svg'));
  expect(images).toHaveLength(1);
  expect(asset(output, manifest.cssAsset)).toContain(`url("/${images[0]!.fileName}")`);
  expect(asset(output, manifest.cssAsset)).toContain('url(./not a file.svg)');
});

it('emits both images in order for an escaped url with a bracket in its filename', async () => {
  const first = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
  const root = await fixture({
    'a[.svg': first,
    'Card.gss': String.raw`.card{background-image:u\72l(./a[.svg), url(./icon.svg) !important}`
  });
  const output = await bundle(root, { build: { cssMinify: false } });
  const images = output.output.filter((entry) => entry.fileName.endsWith('.svg'));
  expect(images).toHaveLength(2);
  const names = [first, '<svg xmlns="http://www.w3.org/2000/svg"/>'].map(
    (bytes) => images.find((entry) => asset(output, entry.fileName) === bytes)!.fileName
  );
  const css = asset(output, JSON.parse(asset(output, 'gss-manifest.json')).cssAsset);
  const urls = names.map((name) => '/' + name.split('/').map(encodeURIComponent).join('/'));
  expect(css).toContain(`url("${urls[0]}"), url("${urls[1]}") !important`);
});

it('rebases publicDir and escaped local URLs while preserving query, fragment and external URLs', async () => {
  const root = await fixture({
    'Card.gss': `.card { background-image: url("./a\\20 b.svg?x=1#shape"/**/), url(/logo.svg?v=2#logo), url(https://example.test/remote.svg), url(#mask), url("data:image/png;base64,AAAA"); }`,
    'a b.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'static/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><circle/></svg>'
  });
  const output = await bundle(root, { base: '/app/', publicDir: 'static' });
  const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
  const css = asset(output, manifest.cssAsset);
  const image = output.output.find((entry) => entry.fileName.endsWith('.svg'))!;
  expect(css).toContain(`url("/app/${image.fileName.replaceAll(' ', '%20')}?x=1#shape")`);
  expect(css).toContain('url("/app/logo.svg?v=2#logo")');
  expect(css).toContain('url(https://example.test/remote.svg)');
  expect(css).toContain('url(#mask)');
  expect(css).toContain('url("data:image/png;base64,AAAA")');
  expect(output.output.filter((entry) => entry.fileName.endsWith('.svg'))).toHaveLength(1);
});

it.each([
  { base: './', prefix: '../../' },
  { base: '', prefix: '../../' },
  { base: '/app/', prefix: '/app/' },
  { base: 'https://cdn.example/app/', prefix: 'https://cdn.example/app/' }
])(
  'resolves asset URLs from the emitted CSS directory with base "$base"',
  async ({ base, prefix }) => {
    const root = await fixture({
      'Card.gss': '.card { background-image: url(./icon.svg?v=1#icon), url(/logo.svg); }',
      'public/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>'
    });
    const output = await bundle(root, {
      base,
      build: {
        rollupOptions: {
          output: {
            assetFileNames: (info) =>
              info.names.some((name) => name.endsWith('.css'))
                ? 'styles/deep/[name]-[hash][extname]'
                : 'images/[name]-[hash][extname]'
          }
        }
      }
    });
    const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
    const css = asset(output, manifest.cssAsset);
    const image = output.output.find((entry) => entry.fileName.endsWith('.svg'))!;
    expect(css).toContain(`url("${prefix}${image.fileName}?v=1#icon")`);
    expect(css).toContain(`url("${prefix}logo.svg")`);
    expect(output.output.filter((entry) => entry.fileName.endsWith('.css'))).toHaveLength(1);
  }
);

it.each(['styles/gss.css', '[hash]/gss.css'])(
  'stabilizes CSS-relative URLs with naming pattern %s',
  async (pattern) => {
    const output = await bundle(await fixture(), {
      base: './',
      build: {
        rollupOptions: {
          output: {
            assetFileNames: (info) =>
              info.names.some((name) => name.endsWith('.css'))
                ? pattern
                : 'images/[name]-[hash][extname]'
          }
        }
      }
    });
    const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
    const image = output.output.find((entry) => entry.fileName.endsWith('.svg'))!;
    expect(asset(output, manifest.cssAsset)).toContain(`url("../${image.fileName}")`);
    expect(output.output.filter((entry) => entry.fileName.endsWith('.css'))).toHaveLength(1);
  }
);

it.each(['./missing.svg', '/missing.svg'])(
  'fails a build for missing local resource %s',
  async (url) => {
    const root = await fixture({ 'Card.gss': `.card { background-image: url(${url}); }` });
    await expect(bundle(root)).rejects.toThrow(/Cannot read GSS asset/);
  }
);

it('rejects root URLs when publicDir is disabled', async () => {
  const root = await fixture({ 'Card.gss': '.card { background-image: url(/icon.svg); }' });
  await expect(bundle(root, { publicDir: false })).rejects.toThrow(/publicDir is disabled/);
});

it('rejects a lazy module that repeats a keyframe name even with identical source', async () => {
  const source = '@keyframes reveal { to { background-image: url(./icon.svg) } }';
  const root = await fixture({
    'main.ts': `import './card/Motion.gss'; document.onclick = () => import('./toast');`,
    'toast.ts': `import './toast/Motion.gss';`,
    'card/Motion.gss': source,
    'toast/Motion.gss': source,
    'card/icon.svg': '<svg fill="blue"/>',
    'toast/icon.svg': '<svg fill="red"/>'
  });
  await expect(bundle(root)).rejects.toMatchObject({
    message: expect.stringMatching(/GSS1301[^\n]*reveal/),
    frame: expect.stringContaining(source)
  });
});

it('emits lazy font resources but excludes assets belonging only to speculative Modules', async () => {
  const root = await fixture({
    'main.ts': `import a from './Card.gss'; document.body.className = a.card; document.body.onclick = () => import('./lazy');`,
    'lazy.ts': `import a from './Font.gss'; export const font = a.text;`,
    'Font.gss':
      '@font-face { font-family: "Demo"; src: url(./demo.woff2) format("woff2"); } .text { font-family: "Demo"; }',
    'demo.woff2': 'font-fixture-bytes',
    'Ghost.gss': '.ghost { background-image: url(./ghost.svg); }',
    'ghost.svg': 'unreachable-asset'
  });
  const output = await bundle(root, {
    plugins: [
      gss({ adapter: react() }),
      {
        name: 'speculative-loader',
        async buildStart() {
          const resolved = await this.resolve('./Ghost.gss', `${root}/main.ts`);
          if (!resolved) {
            throw new Error('Expected dependency.');
          }
          await this.load({ id: resolved.id });
        }
      }
    ]
  });
  const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
  expect(manifest.compiler.modules).toEqual(['Card.gss', 'Font.gss']);
  const font = output.output.find((entry) => entry.fileName.endsWith('.woff2'))!;
  expect(asset(output, font.fileName)).toBe('font-fixture-bytes');
  expect(asset(output, manifest.cssAsset)).toContain(`url("/${font.fileName}") format("woff2")`);
  expect(output.output.some((entry) => entry.fileName.includes('ghost'))).toBe(false);
});

it('emits the asset bytes captured during Module loading, not later filesystem changes', async () => {
  const root = await fixture();
  const output = await bundle(root, {
    plugins: [
      gss({ adapter: react() }),
      {
        name: 'mutate-after-census',
        async buildEnd() {
          await writeFile(join(root, 'icon.svg'), 'changed-after-loading');
        }
      }
    ]
  });
  const image = output.output.find((entry) => entry.fileName.endsWith('.svg'))!;
  expect(asset(output, image.fileName)).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
});

it('fails instead of choosing between inconsistent snapshots of one physical asset', async () => {
  const root = await fixture({
    'main.ts': `import a from './a.gss'; import b from './b.gss'; document.body.className = a.card + b.card;`,
    'a.gss': '.card { background-image: url(./icon.svg); }',
    'b.gss': '.card { background-image: url(./icon.svg); }'
  });
  await expect(
    bundle(root, {
      plugins: [
        gss({ adapter: react() }),
        {
          name: 'split-asset-snapshots',
          async buildStart() {
            for (const name of ['a.gss', 'b.gss']) {
              const resolved = await this.resolve(`./${name}`, `${root}/main.ts`);
              if (!resolved) {
                throw new Error('Expected dependency.');
              }
              await this.load({ id: resolved.id });
              if (name === 'a.gss') {
                await writeFile(join(root, 'icon.svg'), 'changed-between-modules');
              }
            }
          }
        }
      ]
    })
  ).rejects.toThrow(/Inconsistent GSS asset snapshot/);
});

it('deduplicates canonical file aliases without putting asset bytes into JavaScript', async () => {
  const root = await fixture({
    'main.ts': `import a from './Card.gss'; import b from './Other.gss'; document.body.className = a.card + b.card;`,
    'Other.gss': '.card { background-image: url(./alias.svg); }'
  });
  await symlink(join(root, 'icon.svg'), join(root, 'alias.svg'));
  const output = await bundle(root);
  const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
  expect(manifest.compiler.rules).toHaveLength(1);
  expect(manifest.compiler.rules[0].sources).toEqual(['Card.gss', 'Other.gss']);
  expect(output.output.filter((entry) => entry.fileName.endsWith('.svg'))).toHaveLength(1);
  for (const entry of output.output) {
    if (entry.type === 'chunk') {
      expect(entry.code).not.toContain('<svg');
    }
  }
});

it('keeps root-external asset names and outputs stable across workspace relocation', async () => {
  const outputs: Record<string, string>[] = [];
  for (let index = 0; index < 2; index += 1) {
    const root = await fixture({
      'app/index.html':
        '<html><head></head><body><script type="module" src="/main.ts"></script></body></html>',
      'app/main.ts': `import a from './Card.gss'; document.body.className = a.card;`,
      'app/Card.gss': '.card { background-image: url(../shared/icon.svg); }',
      'shared/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>'
    });
    const output = await bundle(`${root}/app`, { base: './' });
    outputs.push(
      Object.fromEntries(
        output.output.map((entry) => [
          entry.fileName,
          entry.type === 'chunk' ? entry.code : asset(output, entry.fileName)
        ])
      )
    );
  }
  expect(outputs[0]).toEqual(outputs[1]);
});

it('fails closed when custom naming and relative URLs cannot stabilize', async () => {
  const root = await fixture();
  await expect(
    bundle(root, {
      base: './',
      build: {
        rollupOptions: {
          output: {
            assetFileNames: (info) =>
              info.names.some((name) => name.endsWith('.css'))
                ? String(info.source).includes('../')
                  ? 'gss.css'
                  : 'styles/gss.css'
                : 'images/[name]-[hash][extname]'
          }
        }
      }
    })
  ).rejects.toThrow(/Cannot stabilize GSS CSS asset URL paths/);
});

it.each(['gss-manifest.json', 'gss.css.map', 'logo.svg'])(
  'rejects generated output collisions with a referenced public file: %s',
  async (file) => {
    const root = await fixture({
      'Card.gss': `.card { background-image: url(/${file}); }`,
      [`public/${file}`]: 'public-resource'
    });
    await expect(
      bundle(root, { build: { rollupOptions: { output: { assetFileNames: 'logo.svg' } } } })
    ).rejects.toThrow(/collides with.*public/);
  }
);

function nextBuild(watcher: Rollup.RollupWatcher): Promise<void> {
  return new Promise((resolve, reject) => {
    function receive(event: Rollup.RollupWatcherEvent) {
      if (event.code === 'BUNDLE_END' || event.code === 'ERROR') {
        watcher.off('event', receive);
        if (event.code === 'ERROR') {
          reject(event.error);
        } else {
          resolve();
        }
      }
    }
    watcher.on('event', receive);
  });
}

it('converges shared registration owners across watched replacement and clean builds', async () => {
  const registration =
    '@property --tone { syntax: "<color>"; inherits: true; initial-value: red; }';
  const aRule = '.a { color: var(--tone); }';
  const bRule = '.b { color: var(--tone); }';
  const root = await fixture({
    'main.ts': `import a from './A.gss'; import b from './B.gss';
      document.body.className = a.a + ' ' + b.b;`,
    'A.gss': `${registration} ${aRule}`,
    'B.gss': `${registration} ${bRule}`
  });
  const watcher = await build({
    root,
    configFile: false,
    plugins: [gss({ adapter: react() })],
    logLevel: 'silent',
    build: { minify: false, watch: watchOptions }
  });
  if (!('on' in watcher)) {
    throw new Error('Expected watcher.');
  }
  watchers.push(watcher);

  async function check(expectedOwners: string[]) {
    const clean = await bundle(root);
    const manifest = JSON.parse(asset(clean, 'gss-manifest.json'));
    const css = asset(clean, manifest.cssAsset);
    const diskManifest = JSON.parse(await readFile(join(root, 'dist/gss-manifest.json'), 'utf8'));
    expect(diskManifest).toEqual(manifest);
    expect(await readFile(join(root, 'dist', manifest.cssAsset), 'utf8')).toBe(css);
    expect(await readFile(join(root, 'dist/gss.css.map'), 'utf8')).toBe(
      asset(clean, 'gss.css.map')
    );
    expect(await readFile(join(root, 'dist/gss-report.json'), 'utf8')).toBe(
      asset(clean, 'gss-report.json')
    );
    expect(
      (await readdir(join(root, 'dist/assets'))).filter((name) => name.endsWith('.css'))
    ).toEqual([manifest.cssAsset.split('/').at(-1)]);
    expect(css.match(/@property --tone \{/g)?.length ?? 0).toBe(expectedOwners.length ? 1 : 0);
    expect(
      manifest.compiler.resources.filter((resource: { name: string }) => resource.name === '--tone')
    ).toEqual(
      expectedOwners.length
        ? [expect.objectContaining({ kind: 'property', name: '--tone', sources: expectedOwners })]
        : []
    );
    return { css, manifest };
  }

  await nextBuild(watcher);
  const shared = await check(['A.gss', 'B.gss']);
  const conflicting = expect(nextBuild(watcher)).rejects.toThrow(/GSS1301[^\n]*--tone/);
  await writeFile(
    join(root, 'B.gss'),
    `${registration.replace('initial-value: red', 'initial-value: blue')} ${bRule}`
  );
  await conflicting;
  const repair = nextBuild(watcher);
  await writeFile(join(root, 'B.gss'), `${registration} ${bRule}`);
  await repair;
  await check(['A.gss', 'B.gss']);
  const removeFirst = nextBuild(watcher);
  await writeFile(join(root, 'A.gss'), aRule);
  await removeFirst;
  const remaining = await check(['B.gss']);
  expect(remaining.css).toBe(shared.css);
  const removeLast = nextBuild(watcher);
  await writeFile(join(root, 'B.gss'), bRule);
  await removeLast;
  const absent = await check([]);
  expect(absent.css).not.toContain('@property --tone');
  const restore = nextBuild(watcher);
  await writeFile(join(root, 'A.gss'), `${registration} ${aRule}`);
  await restore;
  const restored = await check(['A.gss']);
  expect(restored.css).toBe(shared.css);
}, 30000);

it('converges shared font and authored keyframe references through watch resource removal and restoration', async () => {
  const font = '@font-face { font-family: "Demo"; src: url(./demo.woff2) format("woff2"); }';
  const pulse = '@keyframes pulse { from { opacity: 0; } to { opacity: 1; } }';
  const motion = (scope: string, ownsFont: boolean) => `${ownsFont ? font : ''}
    ${scope === 'a' ? pulse : ''}
    .${scope} { font-family: "Demo"; animation-name: pulse; animation-duration: 1s; }`;
  const bothEntries = `import card from './Card.gss'; import a from './A.gss'; import b from './B.gss';
    document.body.className = card.card + a.a + b.b;`;
  const onlyB = `import card from './Card.gss'; import b from './B.gss';
    document.body.className = card.card + b.b;`;
  const onlyCard = `import card from './Card.gss'; document.body.className = card.card;`;
  const root = await fixture({
    'main.ts': bothEntries,
    'Card.gss': '.card { color: black; }',
    'A.gss': motion('a', true),
    'B.gss': motion('b', true),
    'demo.woff2': 'fixture-font-bytes'
  });
  const watcher = await build({
    root,
    configFile: false,
    plugins: [gss({ adapter: react() })],
    logLevel: 'silent',
    build: { minify: false, assetsInlineLimit: 0, watch: watchOptions }
  });
  if (!('on' in watcher)) {
    throw new Error('Expected watcher.');
  }
  watchers.push(watcher);

  async function check(fontOwners: string[], consumers: string[]) {
    const clean = await bundle(root, { build: { assetsInlineLimit: 0 } });
    const manifest = JSON.parse(asset(clean, 'gss-manifest.json'));
    const css = asset(clean, manifest.cssAsset);
    const diskManifest = JSON.parse(await readFile(join(root, 'dist/gss-manifest.json'), 'utf8'));
    expect(diskManifest).toEqual(manifest);
    expect(await readFile(join(root, 'dist', manifest.cssAsset), 'utf8')).toBe(css);
    expect(await readFile(join(root, 'dist/gss.css.map'), 'utf8')).toBe(
      asset(clean, 'gss.css.map')
    );
    expect(await readFile(join(root, 'dist/gss-report.json'), 'utf8')).toBe(
      asset(clean, 'gss-report.json')
    );
    expect(
      (await readdir(join(root, 'dist/assets'))).filter((name) => name.endsWith('.css'))
    ).toEqual([manifest.cssAsset.split('/').at(-1)]);
    const fontAssets = (await readdir(join(root, 'dist/assets'))).filter((name) =>
      name.endsWith('.woff2')
    );
    expect(fontAssets).toHaveLength(fontOwners.length ? 1 : 0);
    if (fontOwners.length) {
      const fontAsset = fontAssets[0]!;
      expect(css).toContain(`url("/assets/${fontAsset}")`);
      expect(await readFile(join(root, 'dist/assets', fontAsset), 'utf8')).toBe(
        'fixture-font-bytes'
      );
      expect(asset(clean, `assets/${fontAsset}`)).toBe('fixture-font-bytes');
    } else {
      expect(css).not.toContain('demo.woff2');
    }
    expect(css.match(/@font-face\s*\{/g)?.length ?? 0).toBe(fontOwners.length ? 1 : 0);
    const hasDefinition = consumers.includes('A.gss');
    expect(css.match(/@keyframes\s+/g) ?? []).toHaveLength(hasDefinition ? 1 : 0);
    expect(
      manifest.compiler.resources.filter(
        (resource: { kind: string }) => resource.kind === 'font-face'
      )
    ).toEqual(fontOwners.length ? [expect.objectContaining({ sources: fontOwners })] : []);
    expect(
      manifest.compiler.resources.filter(
        (resource: { kind: string }) => resource.kind === 'keyframes'
      )
    ).toMatchObject(hasDefinition ? [{ name: 'pulse', sources: ['A.gss'] }] : []);
    const animations = manifest.compiler.rules.filter(
      (rule: { property: string }) => rule.property === 'animation-name'
    ) as { value: string; sources: string[] }[];
    expect(animations).toMatchObject(
      consumers.length ? [{ value: 'pulse', sources: consumers }] : []
    );
    if (consumers.length) {
      expect(css).toContain('animation-name: pulse;');
    }
    return { css, manifest };
  }

  await nextBuild(watcher);
  const initial = await check(['A.gss', 'B.gss'], ['A.gss', 'B.gss']);
  const conflict = expect(nextBuild(watcher)).rejects.toThrow(/GSS1301[^\n]*pulse/);
  await writeFile(join(root, 'B.gss'), pulse + motion('b', true));
  await conflict;
  const repair = nextBuild(watcher);
  await writeFile(join(root, 'B.gss'), motion('b', true));
  await repair;
  expect(await check(['A.gss', 'B.gss'], ['A.gss', 'B.gss'])).toEqual(initial);

  const firstFontRemoved = nextBuild(watcher);
  await writeFile(join(root, 'A.gss'), motion('a', false));
  await firstFontRemoved;
  await check(['B.gss'], ['A.gss', 'B.gss']);
  const lastFontRemoved = nextBuild(watcher);
  await writeFile(join(root, 'B.gss'), motion('b', false));
  await lastFontRemoved;
  const withoutFont = await check([], ['A.gss', 'B.gss']);
  expect(withoutFont.css).not.toContain('demo.woff2');

  const ownerRemoved = nextBuild(watcher);
  await writeFile(join(root, 'main.ts'), onlyB);
  await ownerRemoved;
  await check([], ['B.gss']);
  const consumerRemoved = nextBuild(watcher);
  await writeFile(join(root, 'main.ts'), onlyCard);
  await consumerRemoved;
  const onlyPure = await check([], []);
  expect(onlyPure.css).toContain('color: black;');
  expect(onlyPure.manifest.compiler.modules).toEqual(['Card.gss']);

  const keyframesRestored = nextBuild(watcher);
  await writeFile(join(root, 'main.ts'), bothEntries);
  await keyframesRestored;
  expect((await check([], ['A.gss', 'B.gss'])).css).toBe(withoutFont.css);
  const firstFontRestored = nextBuild(watcher);
  await writeFile(join(root, 'A.gss'), motion('a', true));
  await firstFontRestored;
  await check(['A.gss'], ['A.gss', 'B.gss']);
  const lastFontRestored = nextBuild(watcher);
  await writeFile(join(root, 'B.gss'), motion('b', true));
  await lastFontRestored;
  expect(await check(['A.gss', 'B.gss'], ['A.gss', 'B.gss'])).toEqual(initial);
}, 30000);

it.each(['background-image', 'future-paint'])(
  'refreshes watched asset bytes despite unchanged scope JS and recovers after deletion: %s',
  async (property) => {
    const root = await fixture({ 'Card.gss': `.card { ${property}: url(./icon.svg); }` });
    const watcher = await build({
      root,
      configFile: false,
      plugins: [gss({ adapter: react() })],
      logLevel: 'silent',
      build: {
        minify: false,
        watch: watchOptions,
        rollupOptions: { output: { entryFileNames: 'entry.js' } }
      }
    });
    if (!('on' in watcher)) {
      throw new Error('Expected watcher.');
    }
    watchers.push(watcher);
    await nextBuild(watcher);
    const first = JSON.parse(await readFile(join(root, 'dist/gss-manifest.json'), 'utf8'));
    const js = await readFile(join(root, 'dist/entry.js'), 'utf8');
    const changed = nextBuild(watcher);
    await writeFile(
      join(root, 'icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><circle/></svg>'
    );
    await changed;
    const second = JSON.parse(await readFile(join(root, 'dist/gss-manifest.json'), 'utf8'));
    expect(second.cssAsset).not.toBe(first.cssAsset);
    expect(second.compiler.moduleDetails).toEqual(first.compiler.moduleDetails);
    expect(await readFile(join(root, 'dist/entry.js'), 'utf8')).toBe(js);
    const missing = expect(nextBuild(watcher)).rejects.toThrow(/Cannot read GSS asset/);
    await rm(join(root, 'icon.svg'));
    await missing;
    const recreated = nextBuild(watcher);
    await writeFile(join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await recreated;
    const restored = JSON.parse(await readFile(join(root, 'dist/gss-manifest.json'), 'utf8'));
    expect(restored.cssAsset).toBe(first.cssAsset);
  },
  15000
);

it('retains interleaved media slots when a lazy chunk shares the first two atoms', async () => {
  const a = '@media (min-width:640px){.early{color:red}}';
  const b = '@media (min-width:1024px){.middle{color:blue}}';
  const root = await fixture({
    'main.ts': `import s from './Card.gss'; document.body.className = s.middle + ' ' + s.late; import('./lazy');`,
    'lazy.ts': `import s from './Lazy.gss'; document.body.title = s.early + ' ' + s.middle;`,
    'Card.gss': a + b + a.replace('early', 'late'),
    'Lazy.gss': a + b
  });
  const output = await bundle(root);
  expect(output.output.some((item) => item.type === 'chunk' && item.isDynamicEntry)).toBe(true);
  const manifest = JSON.parse(asset(output, 'gss-manifest.json'));
  const css = asset(output, manifest.cssAsset);
  expect(css.match(/color: (?:red|blue);/g)).toEqual([
    'color: red;',
    'color: blue;',
    'color: red;'
  ]);
  expect(css.match(/@media \(min-width:640px\)/g)).toHaveLength(2);
});
