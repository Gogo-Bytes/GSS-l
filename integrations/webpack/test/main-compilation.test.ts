import { readFileSync } from 'node:fs';
import MiniCssExtractPlugin from 'mini-css-extract-plugin';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile, access, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { webpack, type Stats, type Compiler, type Compilation } from 'webpack';
import { react } from '@gss-l/react';
import { expect, it } from 'vitest';
import { installMainCompilation } from '../dist/main-compilation.js';
import { SourceDiagnosticError } from '../dist/source-loader.js';

const require = createRequire(import.meta.url);

it('uses the main CSS graph across entries, lazy removal, failed input, recovery and empty contributions', async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'gss-main-')));
  const alias = `${root}-alias`;
  await symlink(root, alias, 'dir');
  const source = path.join(root, 'a.gss');
  const index = path.join(root, 'index.js');
  const token = path.join(root, 'token.txt');
  const processor = path.join(root, 'processor.cjs');
  await writeFile(token, 'ok');
  await writeFile(
    processor,
    `const fs=require('node:fs');module.exports=function(css){if(!css.trim())return css;const token=${JSON.stringify(token)};if(fs.readFileSync(token,'utf8')==='fail')throw new Error('processor failure before dependency registration');this.addDependency(token);return css}`
  );
  await writeFile(source, '.card { margin-left: 9px; margin: var(--space); color: red; }');
  await writeFile(path.join(root, 'b.gss'), '.lazy { color: blue; }');
  await writeFile(index, "import a from './a.gss';console.log(a.card);import('./lazy.js');");
  await writeFile(path.join(root, 'other.js'), "console.log('other entry');");
  await writeFile(path.join(root, 'lazy.js'), "import b from './b.gss';console.log(b.lazy);");
  let publication: ReturnType<typeof installMainCompilation>;
  const compiler = webpack({
    context: alias,
    mode: 'development',
    devtool: 'source-map',
    entry: { index: './index.js', other: './other.js' },
    module: {
      rules: [
        {
          test: /\.css$/,
          use: [MiniCssExtractPlugin.loader, require.resolve('css-loader'), processor]
        }
      ]
    },
    output: { path: path.join(root, 'dist') },
    plugins: [
      new MiniCssExtractPlugin(),
      {
        apply(c: Compiler) {
          publication = installMainCompilation(c, {
            config: { projectRoot: alias },
            adapter: react(),
            read: async (id) => ({ source: await readFile(id, 'utf8') })
          });
        }
      }
    ]
  });
  if (!compiler) {
    throw new Error('Missing webpack compiler');
  }
  // Native watch may report extra rounds for initial timestamps or the preceding edit.
  // Select by inputs observed before compilation, never by the CSS result under test.
  let inputs: string[] = [];
  const roundInputs = new WeakMap<Compilation, { inputs: string[]; changed: Set<string> }>();
  compiler.hooks.watchRun.tapPromise('TestInputs', async () => {
    inputs = await Promise.all([index, source, token].map((file) => readFile(file, 'utf8')));
  });
  compiler.hooks.thisCompilation.tap('TestInputs', (compilation) =>
    roundInputs.set(compilation, { inputs, changed: new Set(compiler.modifiedFiles) })
  );
  // Compare publication across the failed round itself. An extra successful watch
  // round between edits may legitimately publish an equivalent new snapshot.
  type Published = NonNullable<typeof publication>['published'];
  const beforeRound = new WeakMap<Compilation, Published>();
  const afterRound = new WeakMap<Compilation, Published>();
  compiler.hooks.thisCompilation.tap('TestPublication', (compilation) => {
    beforeRound.set(compilation, publication!.published);
  });
  compiler.hooks.done.tap('TestPublication', ({ compilation }) => {
    afterRound.set(compilation, publication!.published);
  });
  const expectRetained = (stats: Stats, expected: Published) => {
    const previous = beforeRound.get(stats.compilation);
    expect(previous).toBeDefined();
    expect(previous).toEqual(expected);
    expect(afterRound.get(stats.compilation)).toBe(previous);
  };
  const pending: Stats[] = [];
  let deliver: ((stats: Stats) => void) | undefined;
  let rejectRun: ((error: Error) => void) | undefined;
  const watching = compiler.watch({ aggregateTimeout: 20 }, (error, stats) => {
    if (error) {
      rejectRun?.(error);
      return;
    }
    if (!stats) {
      return;
    }
    if (deliver) {
      const resolve = deliver;
      deliver = undefined;
      resolve(stats);
    } else {
      pending.push(stats);
    }
  });
  if (!watching) {
    throw new Error('Missing webpack watcher');
  }
  const run = () =>
    pending.length
      ? Promise.resolve(pending.shift()!)
      : new Promise<Stats>((resolve, reject) => {
          deliver = resolve;
          rejectRun = reject;
        });
  const currentRun = async (changedFile?: string) => {
    const expected = await Promise.all(
      [index, source, token].map((file) => readFile(file, 'utf8'))
    );
    for (;;) {
      const stats = await run();
      const observed = roundInputs.get(stats.compilation);
      if (
        JSON.stringify(observed?.inputs) !== JSON.stringify(expected) ||
        (changedFile && !observed?.changed.has(changedFile))
      ) {
        continue;
      }
      // watchRun can read new bytes before their invalidation reaches the cached module graph.
      // Require the entry module to have consumed this edit; never wait for the desired CSS.
      const entry = [...stats.compilation.modules].find(
        (module) => 'resource' in module && module.resource === index
      );
      const entryText = String(entry?.originalSource()?.source() ?? '');
      if (!stats.hasErrors()) {
        if (expected[0]!.includes('a.card') && entryText.includes('a.card')) {
          continue;
        }
        if (expected[0]!.includes('no gss') && entryText !== expected[0]) {
          continue;
        }
        if (
          expected[0]!.includes("import('./lazy.js')") !== entryText.includes("import('./lazy.js')")
        ) {
          continue;
        }
      }
      return stats;
    }
  };
  const css = (stats: Stats) =>
    stats.compilation
      .getAssets()
      .filter((a) => a.name.endsWith('.css'))
      .map((a) => readFileSync(path.join(root, 'dist', a.name), 'utf8'))
      .join('\n');
  try {
    const first = await currentRun();
    expect(first.hasErrors(), first.toString({ all: false, errors: true })).toBe(false);
    expect(css(first)).toContain('color: blue');
    expect(css(first)).toContain('margin: var(--space)');
    expect(css(first)).not.toContain('margin-left: 9px');
    for (const entry of first.compilation.entrypoints.values()) {
      expect(entry.getFiles().some((file) => file.endsWith('.css'))).toBe(true);
    }
    await expect(access(path.join(root, '.gss-internal/aggregate.css'))).rejects.toThrow();
    await writeFile(index, "import a from './a.gss';console.log(a.card);");
    const removed = await currentRun(index);
    expect(removed.hasErrors(), removed.toString({ all: false, errors: true })).toBe(false);
    expect(css(removed)).not.toContain('color: blue');
    const previous = publication!.published;
    for (const [cssInput, code] of [
      ['.card {', 'GSS1001'],
      ['@future { .card { color: blue } }', 'GSS1002']
    ] as const) {
      await writeFile(source, cssInput);
      const failed = await currentRun(source);
      expect(failed.hasErrors()).toBe(true);
      const message = failed.toString({ all: false, errors: true, errorDetails: true });
      expect(message).toContain(code);
      expect(message).toContain(`${source}:1:1`);
      expect(message).toContain(`1 | ${cssInput}`);
      expect(message).toContain('^');
      expectRetained(failed, previous);
    }
    await writeFile(source, '.card { color: green; }');
    const recovered = await currentRun(source);
    expect(recovered.hasErrors()).toBe(false);
    expect(css(recovered)).toContain('color: green');
    expect(css(recovered)).not.toContain('color: red');
    const invalidUsage = 'export const View = <div className={a[key]}/>;';
    await writeFile(
      index,
      ["import a from './a.gss';", 'const key = "card";', invalidUsage].join('\n')
    );
    const aliasFailure = await currentRun(index);
    const aliasMessage = aliasFailure.toString({ all: false, errors: true, errorDetails: true });
    expect(aliasMessage).toContain('[GSS2002]');
    expect(aliasMessage).toContain(`${index}:3:${invalidUsage.indexOf('a[key]') + 1}`);
    expect(aliasMessage).toContain('3 | ' + invalidUsage);
    await writeFile(index, "import a from './a.gss';console.log(a.card);");
    expect((await currentRun(index)).hasErrors()).toBe(false);
    const processed = publication!.published;
    await writeFile(token, 'fail');
    const processorFailure = await currentRun(token);
    expect(processorFailure.hasErrors()).toBe(true);
    expectRetained(processorFailure, processed);
    await writeFile(token, 'ok');
    expect((await currentRun(token)).hasErrors()).toBe(false);
    await writeFile(index, "console.log('no gss');");
    const empty = await currentRun(index);
    expect(empty.hasErrors()).toBe(false);
    expect(css(empty)).not.toContain('color:');
    expect([...empty.compilation.fileDependencies]).not.toContain(token);
    expect(publication!.published!.snapshot.manifest.modules).toEqual([]);
  } finally {
    await new Promise<void>((resolve, reject) =>
      watching.close((error) => (error ? reject(error) : resolve()))
    );
    await new Promise<void>((resolve, reject) =>
      compiler.close((error) => (error ? reject(error) : resolve()))
    );
    await rm(alias, { force: true });
    await rm(root, { recursive: true, force: true });
  }
}, 15000);

it('formats only valid ranges against the matching failure snapshot', () => {
  const input = { id: '/style.gss', source: '😀\n.card {\r\n  color: red;\r\n}' };
  const diagnostic = {
    id: input.id,
    code: 'GSS1001',
    message: 'bad',
    phase: 'parse' as const,
    severity: 'error' as const,
    range: { start: 14, end: 19 }
  };
  const formatted = new SourceDiagnosticError([diagnostic], input).message;
  expect(formatted).toContain('/style.gss:3:3');
  expect(formatted).toContain('3 |   color: red;');
  expect(
    new SourceDiagnosticError([diagnostic], { ...input, id: '/other.gss' }).message
  ).not.toContain(' | ');
  expect(
    new SourceDiagnosticError([{ ...diagnostic, range: { start: 1, end: 2 } }], input).message
  ).not.toContain(' | ');
  const multiline = new SourceDiagnosticError(
    [{ ...diagnostic, range: { start: 4, end: 20 } }],
    input
  );
  expect(multiline.message.split('\n').at(-1)).toBe('  |  ^^^^^^');
  const withoutRange = {
    id: input.id,
    code: diagnostic.code,
    message: diagnostic.message,
    phase: diagnostic.phase,
    severity: diagnostic.severity
  };
  expect(new SourceDiagnosticError([withoutRange], input).message).not.toContain(' | ');
});
