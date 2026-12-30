import { mkdir, mkdtemp, realpath, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { webpack, type Configuration, type Stats } from 'webpack';
import MiniCssExtractPlugin from 'mini-css-extract-plugin';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import CssMinimizerPlugin from 'css-minimizer-webpack-plugin';
import { browserslistToTargets, Features } from 'lightningcss';
import { react } from '@gss-l/react';
import { expect, it } from 'vitest';
import { gss, gssCssMinimizers } from '../dist/index.js';

const require = createRequire(import.meta.url);
async function build(config: Configuration): Promise<Stats> {
  const compiler = webpack(config);
  if (!compiler) {
    throw new Error('Missing compiler');
  }
  try {
    return await new Promise((resolve, reject) =>
      compiler.run((error, stats) => {
        if (error) {
          reject(error);
        } else if (!stats || stats.hasErrors()) {
          reject(new Error(stats?.toString({ all: false, errors: true })));
        } else {
          resolve(stats);
        }
      })
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      compiler.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

it.each([false, true])(
  'isolates GSS lowering and preserves native CSS with linked context=%s',
  async (linked) => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'gss-webpack-public-')));
    const alias = `${root}-alias`;
    if (linked) {
      await symlink(root, alias, 'dir');
    }
    const options = {
      parallel: false,
      minimizerOptions: {
        targets: browserslistToTargets(['safari 9']),
        include: Features.LogicalProperties
      }
    };
    const before = structuredClone(options);
    try {
      await writeFile(
        path.join(root, 'a.gss'),
        '.card { margin-inline-start: 1px; margin-left: 2px; }'
      );
      await writeFile(
        path.join(root, 'ordinary.css'),
        '.ordinary { margin-inline-start: 1px; margin-left: 2px; user-select: none; }'
      );
      await writeFile(
        path.join(root, 'entry.js'),
        "import './ordinary.css';import a from './a.gss';console.log(a.card);"
      );
      await writeFile(path.join(root, 'native.js'), "import './ordinary.css';");
      const config = (native: boolean): Configuration => ({
        context: linked ? alias : root,
        mode: 'production',
        devtool: 'source-map',
        entry: native ? { index: './native.js' } : { index: './entry.js', second: './entry.js' },
        output: { path: path.join(root, native ? 'native' : 'gss'), publicPath: '/' },
        module: {
          rules: [
            { test: /\.css$/, use: [MiniCssExtractPlugin.loader, require.resolve('css-loader')] }
          ]
        },
        optimization: {
          splitChunks: false,
          minimizer: native
            ? [
                new CssMinimizerPlugin({
                  ...options,
                  minify: CssMinimizerPlugin.lightningCssMinify
                })
              ]
            : gssCssMinimizers(options)
        },
        plugins: [
          new MiniCssExtractPlugin({ filename: '[name].css' }),
          ...['index', ...(native ? [] : ['second'])].map(
            (name) => new HtmlWebpackPlugin({ filename: `${name}.html`, chunks: [name] })
          ),
          ...(native ? [] : [gss({ adapter: react() })])
        ]
      });
      await build(config(true));
      await build(config(false));
      expect(options).toEqual(before);
      const generated = await readFile(path.join(root, 'gss/gss-l.css'), 'utf8');
      expect(generated).toContain('margin-inline-start:1px');
      expect(generated).toContain('margin-left:2px');
      expect(generated).not.toContain('[dir=');
      expect(await readFile(path.join(root, 'gss/index.css'), 'utf8')).toBe(
        await readFile(path.join(root, 'native/index.css'), 'utf8')
      );
      for (const name of ['index', 'second']) {
        const html = await readFile(path.join(root, 'gss', `${name}.html`), 'utf8');
        expect(html.indexOf(`href="/${name}.css"`)).toBeGreaterThan(-1);
        expect(html.indexOf('href="/gss-l.css"')).toBeGreaterThan(
          html.indexOf(`href="/${name}.css"`)
        );
      }
    } finally {
      await rm(alias, { force: true });
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('preserves @layer order before bundled external @import trees and rebuilds on watched transitive edits', async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'gss-webpack-import-')));
  try {
    await mkdir(path.join(root, 'styles'), { recursive: true });
    await mkdir(path.join(root, 'tokens'), { recursive: true });
    await writeFile(path.join(root, 'ordinary.css'), '.ordinary { color: black; }\n');
    await writeFile(
      path.join(root, 'styles/Card.gss'),
      [
        '@layer cards, theme;',
        '@import "./theme.css" layer(theme) supports(display: grid) (min-width: 600px);',
        '@layer cards { .card { color: blue; --raw: url(./theme.css); } }'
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
      path.join(root, 'entry.js'),
      "import './ordinary.css'; import s from './styles/Card.gss'; console.log(s.card);"
    );

    const makeConfig = (mode: 'production' | 'development', outDir: string): Configuration => ({
      context: root,
      mode,
      entry: { index: './entry.js' },
      output: { path: path.join(root, outDir), publicPath: '/' },
      module: {
        rules: [
          {
            test: /\.css$/,
            oneOf: [
              { dependency: 'url', type: 'asset/resource' },
              { use: [MiniCssExtractPlugin.loader, require.resolve('css-loader')] }
            ]
          },
          { test: /\.svg$/, type: 'asset/resource' }
        ]
      },
      optimization: { splitChunks: false, minimize: false },
      plugins: [
        new MiniCssExtractPlugin({ filename: '[name].css' }),
        new HtmlWebpackPlugin({ filename: 'index.html', chunks: ['index'] }),
        gss({ adapter: react() })
      ]
    });

    await build(makeConfig('production', 'dist'));
    const entryCss = await readFile(path.join(root, 'dist/index.css'), 'utf8');
    const gssCss = await readFile(path.join(root, 'dist/gss-l.css'), 'utf8');
    const html = await readFile(path.join(root, 'dist/index.html'), 'utf8');
    expect(entryCss.indexOf('.ordinary')).toBeGreaterThan(-1);
    expect(entryCss.indexOf('@layer cards, theme;')).toBeGreaterThan(entryCss.indexOf('.ordinary'));
    expect(entryCss.indexOf('@layer theme')).toBeGreaterThan(
      entryCss.indexOf('@layer cards, theme;')
    );
    expect(entryCss).toContain('--tone: red');
    expect(entryCss).toMatch(/url\(\/[a-f0-9]+\.svg\)/);
    expect(gssCss).toContain('@layer cards');
    expect(gssCss).not.toContain('@layer cards, theme;');
    const rawHref = /--raw:\s*url\(["']?([^"')]+)["']?\)/.exec(gssCss)![1]!;
    expect(await readFile(path.join(root, 'dist', rawHref), 'utf8')).toContain(
      '@import "../tokens/base.css";'
    );
    expect(html.indexOf('href="/gss-l.css"')).toBeGreaterThan(html.indexOf('href="/index.css"'));

    const watchCompiler = webpack(makeConfig('development', 'watch-dist'));
    if (!watchCompiler) {
      throw new Error('Missing watch compiler');
    }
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
      const outcome = error ?? (!stats ? new Error('Missing webpack watch stats.') : stats);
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
        updatedCss = await readFile(path.join(root, 'watch-dist/index.css'), 'utf8');
        if (updatedCss.includes('--tone: green')) {
          break;
        }
      }
      expect(updatedCss).toContain('--tone: green');
      expect(updatedCss.indexOf('@layer cards, theme;')).toBeLessThan(
        updatedCss.indexOf('@layer theme')
      );
    } finally {
      await new Promise<void>((resolve) => {
        if (watching) {
          watching.close(() => resolve());
        } else {
          resolve();
        }
      });
      await new Promise<void>((resolve) => watchCompiler.close(() => resolve()));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
