// Design experiment, not a compiler fallback. Only unlayered color rules with simple local tests.
import assert from 'node:assert/strict';
import { log } from 'node:console';
import { chromium } from 'playwright';
import { createGssCompilerSession } from '@gss-l/compiler';
import { parseStylesheet } from '../../compiler/dist/infrastructure/postcss-stylesheet-parser.js';
import {
  renderAttributeCondition,
  renderRelationCombinator
} from '../../compiler/dist/application/selector-rendering.js';

function fixtureOutput(source) {
  const { rules, diagnostics, resources } = parseStylesheet('/p/A.gss', source);
  assert.deepEqual([diagnostics, resources], [[], []]);
  const markers = new Map();
  for (const { nodes } of rules) {
    for (const { name } of nodes) {
      if (!markers.has(name)) {
        markers.set(name, `w${markers.size}`);
      }
    }
  }
  const css = [];
  for (const rule of rules) {
    const { nodes, relations } = rule;
    assert.ok(
      !rule.layer && !rule.conditions.length && !rule.externalCondition && !rule.externalTarget
    );
    assert.ok(
      nodes.every(
        (n) =>
          !n.pseudoElement && !n.hasConditions.length && n.states.every((s) => !s.includes('('))
      )
    );
    const [d] = rule.declarations;
    assert.ok(rule.declarations.length === 1 && d.property === 'color' && !d.important);
    const start = nodes.findIndex(
      (n, i) => n.states.length || n.attributes.length || relations[i] !== 'descendant'
    );
    const selector = nodes
      .slice(start)
      .map((node, i) => {
        const edge = i ? ` ${renderRelationCombinator(relations[start + i - 1])} ` : '';
        return (
          edge +
          `.${markers.get(node.name)}`.repeat(i ? 1 : start + 1) +
          node.attributes.map(renderAttributeCondition).join('') +
          node.states.map((state) => `:${state}`).join('')
        );
      })
      .join('');
    css.push(`${selector}{color:${d.value}}`);
  }
  return { css: css.join('\n'), marker: (scope) => markers.get(scope.split('.').at(-1)) ?? '' };
}

const browser = await chromium.launch();
const page = await browser.newPage();
const colors = { red: 'rgb(255, 0, 0)', blue: 'rgb(0, 0, 255)', green: 'rgb(0, 128, 0)' };
let reads = 0;
const production = new Map();
async function run(name, source, native, cases, admission = 'GSS1101') {
  const baseline = fixtureOutput(source);
  const session = createGssCompilerSession({ projectRoot: '/p' });
  const update = session.replaceStylesheet({ id: '/p/A.gss', source });
  const status = update.committed ? 'atomic' : update.diagnostics[0]?.code;
  assert.equal(status, admission, name);
  production.set(name, status);
  const outputs = [
    ['native', native, () => ''],
    ['baseline', baseline.css, baseline.marker]
  ];
  if (update.committed) {
    assert.equal(update.module.compilationMode, 'atomic');
    outputs.push([
      'production',
      session.finalize().css,
      (scope) => {
        const [root, ...rest] = scope.split('.');
        let node = update.module.scopeSchema.exports[root];
        for (const part of rest) {
          node = node?.targets[part];
        }
        return node?.selfClassName ?? '';
      }
    ]);
  }
  for (const [mode, css, marker] of outputs) {
    for (const [html, focus, expected] of cases) {
      const marked = html.replace(
        /s="([\w.]+)"/g,
        (_, scope) => `data-s="${scope}" class="${marker(scope)}"`
      );
      await page.setContent(`<style>button{color:red}${css}</style>${marked}`);
      if (focus) {
        await page.locator('button').focus();
      }
      const actual = await page
        .locator('button')
        .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).color);
      assert.equal(actual, colors[expected], `${name}: ${mode}: ${html}`);
      reads++;
    }
  }
}
try {
  const target = '<button s="p.b"></button>',
    shallow = '<button s="b"></button>';
  const p = '<i s="p" x y></i>',
    gap = '<i></i>';
  for (const [edge, withGap] of [
    ['>', 'red'],
    [' ', 'blue'],
    ['+', 'red'],
    ['~', 'blue']
  ]) {
    const tree = (attrs, child, separated = false) =>
      edge === '>' || edge === ' '
        ? `<div s="p" ${attrs}>${separated ? `<div x y>${child}</div>` : child}</div>`
        : `<i s="p" ${attrs}></i>${separated ? gap : ''}${child}`;
    await run(
      `endpoints ${JSON.stringify(edge)}`,
      `.b{color:red}.p[x][y] ${edge} .b:focus{color:blue}`,
      `[data-s=p][x][y] ${edge} :is([data-s=b],[data-s="p.b"]):focus{color:blue}`,
      [
        [tree('x y', target), true, 'blue'],
        [tree('x', target.replace('button ', 'button y ')), true, 'red'],
        [tree('x y', target), false, 'red'],
        [tree('x y', shallow), true, 'blue'],
        [tree('x y', target, true), true, withGap]
      ],
      'atomic'
    );
  }
  await run(
    'existing child endpoints',
    '.p[x] > .b[y]:focus{color:blue}',
    '[data-s=p][x] > [data-s="p.b"][y]:focus{color:blue}',
    [
      ['<div s="p" x><button s="p.b" y></button></div>', true, 'blue'],
      ['<div s="p" y><button s="p.b" x></button></div>', true, 'red']
    ],
    'atomic'
  );
  await run(
    'competing swapped endpoints',
    '.p[x] > .b[y]{color:blue}.p[y] > .b[x]{color:green}',
    '[data-s=p][x] > [data-s="p.b"][y]{color:blue}[data-s=p][y] > [data-s="p.b"][x]{color:green}',
    [
      ['<div s="p" x><button s="p.b" y></button></div>', false, 'blue'],
      ['<div s="p" x y><button s="p.b" x y></button></div>', false, 'green']
    ],
    'atomic'
  );
  await run(
    'ownership prefix + middle witness',
    '.layout .p[x] > .m[z] + .b:focus{color:blue}',
    '[data-s="layout.p"][x] > [data-s="layout.p.m"][z] + [data-s="layout.p.m.b"]:focus{color:blue}',
    [
      [
        '<div s="layout.p" x><i s="layout.p.m" z></i><button s="layout.p.m.b"></button></div>',
        true,
        'blue'
      ],
      [
        '<div s="layout.p" x z><i s="layout.p.m"></i><button s="layout.p.m.b"></button></div>',
        true,
        'red'
      ]
    ],
    'atomic'
  );
  await run(
    'split siblings',
    '.p[x][y] ~ .b:focus{color:blue}',
    '[data-s=p][x][y] ~ [data-s="p.b"]:focus{color:blue}',
    [
      [`<i s="p" x></i><i s="p" y></i>${target}`, true, 'red'],
      [p + target, true, 'blue']
    ],
    'atomic'
  );
  const chain = (pAttrs, mAttrs) =>
    `<div s="p" ${pAttrs}><div s="p.m" ${mAttrs}><button s="p.m.b"></button></div></div>`;
  await run(
    'same value, tests on different witnesses',
    '.p[x][y] > .m > .b{color:blue}.p[x] > .m[y] > .b{color:blue}',
    '[data-s=p][x][y] > [data-s="p.m"] > [data-s="p.m.b"], [data-s=p][x] > [data-s="p.m"][y] > [data-s="p.m.b"]{color:blue}',
    [
      [chain('x y', ''), false, 'blue'],
      [chain('x', 'y'), false, 'blue'],
      [chain('x', ''), false, 'red']
    ],
    'atomic'
  );
  await run(
    'repeated ownership name',
    '.p .p .b{color:green}.p[x] .b{color:blue}',
    '[data-s="p.p.b"][data-s="p.p.b"][data-s="p.p.b"]{color:green}:is([data-s=p],[data-s="p.p"])[x] [data-s="p.p.b"]{color:blue}',
    [
      ['<button s="p.p.b"></button>', false, 'green'],
      ['<div s="p" x><button s="p.p.b"></button></div>', false, 'blue'],
      ['<div s="p.p" x><button s="p.p.b"></button></div>', false, 'blue']
    ],
    'atomic'
  );
  const nesting = (outer, inner, focusTarget = 'p.p.p.b') =>
    `<div s="${outer}" x><div><div s="${inner}" y><button s="${focusTarget}"></button></div></div></div>`;
  const deep = '[data-s="p.p.p.b"]';
  await run(
    'multiple conditioned ancestors, repeated local name',
    '.p .p .p .b{color:green}.p[x] .p[y] .b:focus{color:blue}',
    `${deep.repeat(4)}{color:green}[data-s$="p"][x] [data-s$="p"][y] ${deep}:focus{color:blue}`,
    [
      [nesting('p', 'p.p'), true, 'blue'],
      [nesting('p', 'p.p.p'), true, 'blue'],
      [nesting('p.p', 'p.p.p'), true, 'blue'],
      [nesting('p.p', 'p.p'), true, 'blue'],
      [nesting('p.p.p', 'p.p'), true, 'blue'],
      [nesting('p', 'p.p'), false, 'green']
    ],
    'atomic'
  );
  for (const reverse of [false, true]) {
    const rules = ['.p[x] ~ .b:focus{color:green}', '.p[y] ~ .b:focus{color:blue}'];
    const ref = [
      '[data-s=p][x] ~ [data-s="p.b"]:focus{color:green}',
      '[data-s=p][y] ~ [data-s="p.b"]:focus{color:blue}'
    ];
    await run(
      `two independent witnesses reverse=${reverse}`,
      (reverse ? rules.reverse() : rules).join(''),
      (reverse ? ref.reverse() : ref).join(''),
      [[`<i s="p" x></i><i s="p" y></i>${target}`, true, reverse ? 'green' : 'blue']],
      'atomic'
    );
    const descendant = ['.p[x] .b[data-mode=a]{color:green}', '.p[x] .b[data-mode=b]{color:blue}'];
    const descRef = [
      '[data-s=p][x] [data-s="p.b"][data-mode=a]{color:green}',
      '[data-s=p][x] [data-s="p.b"][data-mode=b]{color:blue}'
    ];
    await run(
      `distinct descendant target conditions reverse=${reverse}`,
      (reverse ? descendant.reverse() : descendant).join(''),
      (reverse ? descRef.reverse() : descRef).join(''),
      [
        ['<div s="p" x><button s="p.b" data-mode=a></button></div>', false, 'green'],
        ['<div s="p" x><button s="p.b" data-mode=b></button></div>', false, 'blue'],
        ['<div s="p" x><button s="p.b"></button></div>', false, 'red']
      ],
      'atomic'
    );
    const middle = ['.p > .m[y] > .b{color:green}', '.p[x] > .m > .b{color:blue}'];
    const middleRef = [
      '[data-s=p] > [data-s="p.m"][y] > [data-s="p.m.b"]{color:green}',
      '[data-s=p][x] > [data-s="p.m"] > [data-s="p.m.b"]{color:blue}'
    ];
    await run(
      `middle contributes equal strength reverse=${reverse}`,
      (reverse ? middle.reverse() : middle).join(''),
      (reverse ? middleRef.reverse() : middleRef).join(''),
      [[chain('x', 'y'), false, reverse ? 'green' : 'blue']],
      'atomic'
    );
    const pairs = ['.p + .b{color:green}', '.p ~ .b{color:blue}'];
    const native = [
      '[data-s=p] + [data-s="p.b"]{color:green}',
      '[data-s=p] ~ [data-s="p.b"]{color:blue}'
    ];
    await run(
      `sibling source order control reverse=${reverse}`,
      (reverse ? pairs.reverse() : pairs).join(''),
      (reverse ? native.reverse() : native).join(''),
      [
        [p + target, false, reverse ? 'green' : 'blue'],
        [p + gap + target, false, 'blue']
      ],
      'atomic'
    );
  }
  log(
    `Chromium ${browser.version()}: ${reads} computed colors; current compiler:`,
    Object.fromEntries(production)
  );
} finally {
  await browser.close();
}
