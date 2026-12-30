import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rspack, type RuleSetRule, type Stats } from '@rspack/core';
import { gss, gssCssMinimizers } from '@gss-l/rspack';
import { react } from '@gss-l/react';
import { expect, it } from 'vitest';
import {
  isolatedCssMinimizers,
  isolateCssLoaders,
  orderGssStylesheets
} from '../src/css-isolation.js';

it('preserves host options and disables only GSS logical lowering', () => {
  const options = {
    targets: ['safari >= 9'],
    include: { logicalProperties: true, nesting: true },
    exclude: { vendorPrefixes: true }
  };
  const loader = { ident: 'host-lightning', loader: 'builtin:lightningcss-loader', options };
  const rules: RuleSetRule[] = [{ oneOf: [{ use: () => [loader] }] }];
  isolateCssLoaders(rules, '/project/.gss-internal/aggregate.css');
  const selected = rules[0]!.oneOf![0];
  if (!selected || typeof selected !== 'object') {
    throw new Error('Expected CSS rule');
  }
  const branch = selected.rules?.[0];
  if (!branch || typeof branch !== 'object') {
    throw new Error('Expected scoped rule');
  }
  const gssRule = branch.oneOf?.[0];
  const ordinaryRule = branch.oneOf?.[1];
  if (
    !gssRule ||
    typeof gssRule !== 'object' ||
    !ordinaryRule ||
    typeof ordinaryRule !== 'object'
  ) {
    throw new Error('Expected resource branches');
  }
  const use = gssRule.use;
  if (typeof use !== 'function') {
    throw new Error('Expected native use callback');
  }
  const request = {
    resource: '/project/ordinary.css',
    realResource: '/project/ordinary.css',
    resourceQuery: '',
    resourceFragment: '',
    issuerLayer: '',
    issuer: '/project/index.js'
  };
  expect(typeof ordinaryRule.use === 'function' && ordinaryRule.use(request)).toEqual([loader]);
  const scoped = use({ ...request, resource: '/project/.gss-internal/aggregate.css' });
  expect(scoped).toEqual([
    {
      ident: 'host-lightning:gss-logical',
      loader: loader.loader,
      options: {
        targets: options.targets,
        include: { logicalProperties: false, nesting: true },
        exclude: { logicalProperties: true, vendorPrefixes: true }
      }
    }
  ]);
  expect(options.include.logicalProperties).toBe(true);
  const result = isolatedCssMinimizers({ test: /\.css$/, minimizerOptions: options });
  expect(result[0]!.minimizerOptions?.exclude).toEqual({
    logicalProperties: true,
    vendorPrefixes: true
  });
  expect(result[1]!.minimizerOptions).toBe(options);
});

it('moves only stylesheet slots, retaining ordinary order and all tag attributes', () => {
  const gss = { href: '/static/css/gss-l.hash.css?version=1', nonce: 'nonce' };
  const a = { href: '/a.css' };
  const b = { href: '/b.css' };
  const script = { script: true };
  const tags = [gss, script, a, b];
  orderGssStylesheets(tags, (tag) => ('href' in tag ? tag.href : undefined));
  expect(tags).toEqual([a, script, b, gss]);
  expect(tags[3]).toBe(gss);
});

it.each(['[name].[contenthash].css', '[contenthash].css'])(
  'isolates native CSS or rejects unnamed CSS assets: %s',
  async (cssFilename) => {
    const root = await mkdtemp(path.join(tmpdir(), 'gss-isolation-'));
    const config = { targets: ['safari >= 9'] };
    await writeFile(path.join(root, 'image %20.svg'), '<svg id="correct-asset"/>');
    await writeFile(path.join(root, 'image  .svg'), '<svg id="wrong-asset"/>');
    await writeFile(
      path.join(root, 'index.js'),
      "import a from './a.gss';import './ordinary.css';console.log(a.a);"
    );
    await writeFile(
      path.join(root, 'second.js'),
      "import a from './a.gss';import './ordinary.css';console.log(a.a);"
    );
    await writeFile(
      path.join(root, 'a.gss'),
      '.a { margin-inline-start: 1px; margin-left: 2px; color: red; background-image: url("./image%20%2520.svg#shape"); }'
    );
    await writeFile(
      path.join(root, 'ordinary.css'),
      '.ordinary { margin-inline-start: 1px; margin-left: 2px; color: blue; background-image: url("./image%20%2520.svg#shape"); }'
    );
    const compiler = rspack({
      context: root,
      mode: 'production',
      entry: { index: './index.js', second: './second.js' },
      output: { path: path.join(root, 'dist'), cssFilename },
      experiments: { css: true },
      optimization: {
        splitChunks: false,
        minimizer: gssCssMinimizers({ minimizerOptions: config })
      },
      module: {
        rules: [
          { test: /\.svg$/, type: 'asset/resource' },
          {
            test: /\.css$/,
            type: 'css',
            use: [{ loader: 'builtin:lightningcss-loader', options: config }]
          }
        ]
      },
      plugins: [
        new rspack.HtmlRspackPlugin({ filename: 'index.html', chunks: ['index'] }),
        new rspack.HtmlRspackPlugin({ filename: 'second.html', chunks: ['second'] }),
        gss({ adapter: react() })
      ]
    });
    try {
      const stats = await new Promise<Stats>((resolve, reject) =>
        compiler.run((error, stats) =>
          error ? reject(error) : stats ? resolve(stats) : reject(new Error('No stats'))
        )
      );
      if (cssFilename === '[contenthash].css') {
        expect(stats.hasErrors()).toBe(true);
        expect(stats.toString({ all: false, errors: true })).toContain(
          'GSS CSS isolation requires'
        );
        return;
      }
      expect(stats.hasErrors(), stats.toString({ all: false, errors: true })).toBe(false);
      const assets = stats.compilation.getAssets();
      const gss = assets.find((asset) => /^gss-l\..*\.css$/.test(asset.name))!;
      expect(gss).toBeDefined();
      const svg = assets.filter((asset) => asset.name.endsWith('.svg'));
      expect(svg).toHaveLength(1);
      expect(String(svg[0]!.source.source())).toContain('correct-asset');
      expect(String(gss.source.source())).toContain('margin-inline-start:1px');
      expect(String(gss.source.source())).not.toContain(':lang');
      const ordinary = assets.filter((asset) => asset.name.endsWith('.css') && asset !== gss);
      expect(ordinary.length).toBeGreaterThan(0);
      expect(String(gss.source.source()).match(/url\([^)]+\)/)?.[0]).toBe(
        String(ordinary[0]!.source.source()).match(/url\([^)]+\)/)?.[0]
      );
      expect(ordinary.every((asset) => String(asset.source.source()).includes(':lang'))).toBe(true);
      for (const name of ['index.html', 'second.html']) {
        const html = String(assets.find((asset) => asset.name === name)!.source.source());
        const css = [...html.matchAll(/href="([^"]+\.css)"/g)].map((match) => match[1]!);
        expect(css.at(-1)).toContain(gss.name);
      }
      expect(
        compiler.options.optimization.splitChunks &&
          compiler.options.optimization.splitChunks.cacheGroups?.default
      ).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) =>
        compiler.close((error) => (error ? reject(error) : resolve()))
      );
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('preserves @layer order ahead of bundled @import trees and rebuilds on watched transitive edits', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'gss-rspack-import-'));
  try {
    await mkdir(path.join(root, 'styles'), { recursive: true });
    await mkdir(path.join(root, 'tokens'), { recursive: true });
    await writeFile(path.join(root, 'ordinary.css'), '.ordinary { color: black; }\n');
    await writeFile(
      path.join(root, 'styles/Card.gss'),
      [
        '@layer cards, theme;',
        '@import "./theme.css" layer(theme) supports(display: grid) (min-width: 600px);',
        '@layer cards { .card { margin-inline-start: 1px; color: blue; --raw: url(./theme.css); } }'
      ].join('\n')
    );
    await writeFile(
      path.join(root, 'styles/theme.css'),
      '@import "../tokens/base.css";\n[data-x] { color: var(--tone); background-image: url("./tile.svg"); }\n'
    );
    await writeFile(path.join(root, 'tokens/base.css'), ':root { --tone: red; }\n');
    await writeFile(
      path.join(root, 'styles/tile.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="gold"/></svg>'
    );
    await writeFile(
      path.join(root, 'index.js'),
      "import './ordinary.css'; import s from './styles/Card.gss'; console.log(s.card);"
    );

    const makeCompiler = (mode: 'production' | 'development', outDir: string) =>
      rspack({
        context: root,
        mode,
        entry: { index: './index.js' },
        output: { path: path.join(root, outDir), cssFilename: '[name].css' },
        experiments: { css: true },
        optimization: { splitChunks: false, minimize: false },
        module: {
          rules: [
            {
              test: /\.css$/,
              oneOf: [{ dependency: 'url', type: 'asset/resource' }, { type: 'css' }]
            },
            { test: /\.svg$/, type: 'asset/resource' }
          ]
        },
        plugins: [
          new rspack.HtmlRspackPlugin({ filename: 'index.html', chunks: ['index'] }),
          gss({ adapter: react() })
        ]
      });

    const prod = makeCompiler('production', 'dist');
    try {
      const stats = await new Promise<Stats>((resolve, reject) =>
        prod.run((error, result) =>
          error ? reject(error) : result ? resolve(result) : reject(new Error('No stats'))
        )
      );
      expect(stats.hasErrors(), stats.toString({ all: false, errors: true })).toBe(false);
      const assets = stats.compilation.getAssets();
      const entryCss = String(assets.find((a) => a.name === 'index.css')!.source.source());
      const gssCss = String(assets.find((a) => a.name === 'gss-l.css')!.source.source());
      expect(entryCss.indexOf('.ordinary')).toBeGreaterThan(-1);
      expect(entryCss.indexOf('@layer cards, theme;')).toBeGreaterThan(
        entryCss.indexOf('.ordinary')
      );
      expect(entryCss.indexOf('@layer theme')).toBeGreaterThan(
        entryCss.indexOf('@layer cards, theme;')
      );
      expect(entryCss).toContain('--tone: red');
      expect(assets.some((a) => a.name.endsWith('.svg'))).toBe(true);
      expect(gssCss).toContain('@layer cards');
      expect(gssCss).not.toContain('@layer cards, theme;');
      const rawName = /--raw:\s*url\(["']?\/?([^"')]+)["']?\)/.exec(gssCss)![1]!;
      expect(String(assets.find((a) => a.name === rawName)!.source.source())).toContain(
        '@import "../tokens/base.css";'
      );
    } finally {
      await new Promise<void>((resolve) => prod.close(() => resolve()));
    }

    const watchCompiler = makeCompiler('development', 'watch-dist');
    const queue: (Stats | Error)[] = [];
    let notify: { resolve(stats: Stats): void; reject(error: Error): void } | undefined;
    const nextStats = () => {
      if (queue.length) {
        const next = queue.shift()!;
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      }
      return new Promise<Stats>((resolve, reject) => {
        notify = { resolve, reject };
      });
    };
    const watching = watchCompiler.watch({ aggregateTimeout: 20 }, (error, stats) => {
      const outcome = error ?? (!stats ? new Error('Missing Rspack watch stats.') : stats);
      if (notify) {
        const { resolve, reject } = notify;
        notify = undefined;
        if (outcome instanceof Error) {
          reject(outcome);
        } else {
          resolve(outcome);
        }
      } else {
        queue.push(outcome);
      }
    });
    try {
      const first = await nextStats();
      expect(first.hasErrors()).toBe(false);
      await writeFile(path.join(root, 'tokens/base.css'), ':root { --tone: green; }\n');
      let updatedCss = '';
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const next = await nextStats();
        expect(next.hasErrors(), next.toString({ all: false, errors: true })).toBe(false);
        const entry = next.compilation.getAssets().find((a) => a.name === 'index.css');
        updatedCss = entry ? String(entry.source.source()) : '';
        if (updatedCss.includes('--tone: green')) {
          break;
        }
      }
      expect(updatedCss).toContain('--tone: green');
      expect(updatedCss.indexOf('@layer cards, theme;')).toBeLessThan(
        updatedCss.indexOf('@layer theme')
      );
    } finally {
      await new Promise<void>((resolve) => watching.close(() => resolve()));
      await new Promise<void>((resolve) => watchCompiler.close(() => resolve()));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
