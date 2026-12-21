/* global document, getComputedStyle */
import assert from 'node:assert/strict';
import { createGssCompilerSession } from '@gss-l/compiler';
import { PNG } from 'pngjs';

async function checkExternalEdges(page) {
  for (const reverse of [false, true]) {
    const rules = [
      [' ', 1],
      [' > ', 2],
      [' ~ ', 3],
      [' + ', 4]
    ];
    if (reverse) {
      rules.reverse();
    }
    const sheet = (target) =>
      rules.map(([edge, value]) => `.row${edge}${target}{margin-left:${value}px}`).join('');
    const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
    const result = session.replaceStylesheet({
      id: '/p/Row.gss',
      source: sheet(':global(button)')
    });
    assert.deepEqual(result.diagnostics, []);
    const { row } = result.module.scopeSchema.exports;
    assert.deepEqual(Object.keys(row.targets), []);
    for (const [css, cls] of [
      [sheet('button'), 'row'],
      [session.finalize().css, row.selfClassName]
    ]) {
      await page.setContent(
        `<style>button{margin:0}${css}</style><button></button><div class="${cls}">` +
          '<button></button><div><button></button></div></div><button></button><button></button>'
      );
      const margins = await page
        .locator('button')
        .evaluateAll((nodes) => nodes.map((el) => getComputedStyle(el).marginLeft));
      assert.deepEqual(margins, [
        '0px',
        reverse ? '1px' : '2px',
        '1px',
        reverse ? '3px' : '4px',
        '3px'
      ]);
    }
  }
}

async function checkCustomPropertyNames(page) {
  const escaped = String.raw`--t\6fne`;
  for (const [body, expected] of [
    [`--tone:.25;${escaped}:.75`, '0.75'],
    [`${escaped}:.75;--tone:.25`, '0.25'],
    [`--tone:.25!important;${escaped}:.75`, '0.25'],
    [`--tone:.25;${escaped}:var(--missing)`, '1'],
    [`--tone:.25;--TONE:.75`, '0.25'],
    [`--tone:.25;width:7px;${escaped}:.75`, '0.75']
  ]) {
    const source = `.card{${body};opacity:var(--tone)}`;
    for (const target of [false, true]) {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        namingMode: 'production',
        ...(target ? { compatibilityTargetStages: [{ chrome: '120' }] } : {})
      });
      const result = session.replaceStylesheet({ id: '/project/Card.gss', source });
      assert.equal(result.module?.compilationMode, 'atomic');
      const classes = result.module.scopeSchema.exports.card.selfClassName;
      await page.setContent(
        `<style>${source}</style><style>${session.finalize().css}</style>` +
          `<i class="card"></i><i class="${classes}"></i><i></i>`
      );
      assert.deepEqual(
        await page
          .locator('i')
          .evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).opacity)),
        [expected, expected, '1'],
        `${body}, target=${target}`
      );
    }
  }
}

async function checkEscapedLeadingDash(page) {
  const upper = String.raw`\--Tone`,
    lower = '--tone:.2';
  for (const [body, tone, alpha] of [
    [`${lower};${upper}:.4`, '.4', '0.4'],
    [`${upper}:.4;${lower}`, '.4', '0.4'],
    [String.raw`\--Tone:.4;\--tone:.2`, '.4', '0.4'],
    [`--Tone:.1!important;${upper}:.4;${lower}`, '.1', '0.1'],
    [`${upper}:.4;${upper}:var(--missing);${lower}`, '', '0.8']
  ]) {
    for (const deep of [false, true]) {
      const selector = deep ? '.panel .card' : '.card';
      const source = `${selector}{${body};opacity:var(--Tone,.8)}`;
      for (const target of [false, true]) {
        const session = createGssCompilerSession({
          projectRoot: '/p',
          ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
        });
        const result = session.replaceStylesheet({ id: '/p/Card.gss', source });
        assert.equal(result.module?.compilationMode, 'atomic');
        const { card, panel } = result.module.scopeSchema.exports;
        // A selected deep ownership path needs no matching DOM ancestor. The native control does.
        await page.setContent(
          `<style>${source}${session.finalize().css}</style><section class="panel"><i class="card"></i></section>` +
            `<i class="${(deep ? panel.targets.card : card).selfClassName}"></i><i></i>`
        );
        const readings = await page.locator('i').evaluateAll((els) =>
          els.map((el) => {
            const css = getComputedStyle(el);
            return [
              css.getPropertyValue('--Tone').trim(),
              css.getPropertyValue('--tone').trim(),
              css.opacity
            ];
          })
        );
        assert.deepEqual(
          readings,
          [
            [tone, '.2', alpha],
            [tone, '.2', alpha],
            ['', '', '1']
          ],
          source
        );
      }
    }
  }
}

async function checkWholeCustomPropertyName(page) {
  for (const [name, reference] of [
    [String.raw`--Tone\ `, '--Tone '],
    ['\\--T\u00a0one', '--T\u00a0one']
  ]) {
    const source = `.card{--Tone:.2;${name}:.4;opacity:var(${name},.8)}`;
    for (const target of [false, true]) {
      const session = createGssCompilerSession({
        projectRoot: '/p',
        ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
      });
      const update = session.replaceStylesheet({ id: '/p/Card.gss', source });
      assert.ok(update.committed);
      await page.setContent(
        `<style>${source}${session.finalize().css}</style>` +
          `<i class="card"></i><i class="${update.module.scopeSchema.exports.card.selfClassName}"></i><i></i>`
      );
      const values = await page.locator('i').evaluateAll(
        (nodes, key) =>
          nodes.map((el) => {
            const s = getComputedStyle(el);
            return [s.getPropertyValue(key).trim(), s.getPropertyValue('--Tone').trim(), s.opacity];
          }),
        reference
      );
      assert.deepEqual(
        values,
        [
          ['.4', '.2', '0.4'],
          ['.4', '.2', '0.4'],
          ['', '', '1']
        ],
        source
      );
    }
  }
}

async function checkAuthoredAnimationNames(page) {
  for (const [declaration, name] of [
    [String.raw`animat\69on:fade 1s -2s both paused`, 'fade'],
    [
      String.raw`animation-n\61me:fade;animation-duration:1s;animation-delay:-2s;animation-fill-mode:both;animation-play-state:paused`,
      'fade'
    ],
    ['animation:1s linear', 'linear']
  ]) {
    const source = `@keyframes ${name}{to{opacity:.4}}.card{${declaration}}`;
    const session = createGssCompilerSession({ projectRoot: '/project' });
    const result = session.replaceStylesheet({ id: '/project/Card.gss', source });
    assert.equal(result.committed, true);
    await page.setContent(`<style>${session.finalize().css}</style><i></i>`);
    const card = page.locator('i');
    for (const on of [true, false, true]) {
      await card.evaluate(
        (el, cls) => {
          el.className = cls;
        },
        on ? result.module.scopeSchema.exports.card.selfClassName : ''
      );
      const actual = await card.evaluate((el) => [
        getComputedStyle(el).opacity,
        el.getAnimations().map((a) => a.animationName)
      ]);
      assert.deepEqual(actual, on && name === 'fade' ? ['0.4', ['fade']] : ['1', []], source);
    }
  }
}

async function checkKeyframeCustomPropertyNames(page) {
  const upper = String.raw`\--Tone:.4`,
    lower = '--tone:.2';
  const animation = '.card{animation:fade 1s -2s both paused;opacity:var(--Tone,.8)}';
  for (const target of [false, true]) {
    for (const writes of [upper, `${upper};${lower}`, `${lower};${upper}`]) {
      const source = `@keyframes fade{to{${writes}}}${animation}`;
      const session = createGssCompilerSession({
        projectRoot: '/p',
        ...(target && { compatibilityTargetStages: [{ chrome: '120' }] })
      });
      const result = session.replaceStylesheet({ id: '/p/Card.gss', source });
      assert.deepEqual(result.diagnostics, []);
      // Each stylesheet must supply its own fade definition, not borrow the other one's.
      for (const [css, cls] of [
        [source, 'card'],
        [session.finalize().css, result.module.scopeSchema.exports.card.selfClassName]
      ]) {
        await page.setContent(`<style>${css}</style><i class="${cls}"></i><i></i>`);
        const actual = await page.locator('i').evaluateAll((nodes) =>
          nodes.map((el) => {
            const s = getComputedStyle(el);
            return [
              s.getPropertyValue('--Tone').trim(),
              s.getPropertyValue('--tone').trim(),
              s.opacity
            ];
          })
        );
        assert.deepEqual(
          actual,
          [
            ['.4', writes === upper ? '' : '.2', '0.4'],
            ['', '', '1']
          ],
          source
        );
      }
    }
  }
}

async function checkMixedCustomPropertySlots(page) {
  const x = '.card:global(.x){width:1px;height:2px;--tone:.25;color:red;--tone:.5}';
  const y = String.raw`.card:global(.y){--t\6fne:.75}`;
  for (const [source, both] of [
    [x + y, '0.75'],
    [y + x, '0.5']
  ]) {
    const session = createGssCompilerSession({ projectRoot: '/project', namingMode: 'production' });
    const result = session.replaceStylesheet({ id: '/project/Card.gss', source });
    assert.equal(result.module?.compilationMode, 'atomic');
    const compiled = result.module.scopeSchema.exports.card.selfClassName;
    const native = source.replaceAll(':global(.x)', '.x').replaceAll(':global(.y)', '.y');
    await page.setContent(
      `<style>i{opacity:var(--tone,1)}${native}${session.finalize().css}</style>` +
        ['card', compiled]
          .flatMap((cls) => ['', 'x', 'y', 'x y'].map((flags) => `<i class="${cls} ${flags}"></i>`))
          .join('')
    );
    const expected = ['1', '0.5', '0.75', both];
    assert.deepEqual(
      await page.locator('i').evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).opacity)),
      [...expected, ...expected]
    );
  }
}

async function checkEscapedGridLine(page) {
  const grid = String.raw`section{display:grid;width:80px;grid-template-columns:30px [slot\20] 50px;grid-auto-columns:10px}`;
  const named = [String.raw`slot\ `, 30, 50];
  for (const [source, expected] of [
    [String.raw`.card{\--Line:slot\ /**/;grid-column-start:var(--Line)}`, named],
    [String.raw`.card{\--Line:slot\ ;grid-column-start:var(--Line)}`, ['slot\uFFFD', 90, 10]],
    [String.raw`.card{grid-column-start:slot\ ;}`, named],
    [String.raw`.card{grid-column-start:slot\ }`, named],
    [String.raw`.card{grid-column-start:slot\20 !important}`, named],
    [String.raw`.card{--line:slot\ /**/;grid-column-start:var(--line)}`, named],
    // Chromium 145 substitutes a replacement character for the bare terminal escape in this custom property.
    [String.raw`.card{--line:slot\ ;grid-column-start:var(--line)}`, ['slot\uFFFD', 90, 10]]
  ]) {
    for (const preserved of [false, true]) {
      for (const target of [false, true]) {
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production',
          ...(target ? { compatibilityTargetStages: [{ chrome: '120' }] } : {})
        });
        const result = session.replaceStylesheet({
          id: '/project/Grid.gss',
          source: source + (preserved ? '.unused{order:1}' : '')
        });
        assert.equal(result.module?.compilationMode, 'atomic');
        const classes = result.module.scopeSchema.exports.card.selfClassName;
        await page.setContent(
          `<style>${grid}${source}</style><style>${session.finalize().css}</style>` +
            ['card', classes, ''].map((c) => `<section><i class="${c}"></i></section>`).join('')
        );
        const actual = await page.locator('i').evaluateAll((nodes) =>
          nodes.map((n) => {
            const rect = n.getBoundingClientRect();
            return [
              getComputedStyle(n).gridColumnStart,
              rect.left - n.parentElement.getBoundingClientRect().left,
              rect.width
            ];
          })
        );
        assert.deepEqual(
          actual,
          [expected, expected, ['auto', 0, 30]],
          `${result.module.compilationMode}, target=${target}: ${source}`
        );
      }
    }
  }
}

async function checkDeclarationPriority(page) {
  const early = String.raw`.card{opacity:.4 !\69mportant}`,
    late = '.card{opacity:.8}';
  for (const [source, expected] of [
    [early + late, '0.4'],
    [late + early, '0.4'],
    ['.card{opacity:.4 !important}' + late, '0.4'],
    ['.card{opacity:.4}' + late, '0.8'],
    [early + '.card{opacity:.8 !IMPORTANT}', '0.8'],
    [String.raw`.card{opacity:var(--missing) !/**/\000049 mPortAnt}` + late, '1'],
    [String.raw`.card{--fade:.4 !import\61nt}.card{--fade:.8;opacity:var(--fade)}`, '0.4'],
    [
      String.raw`.card{--fade:var(--missing, !\69mportant)}.card{--fade:.8;opacity:var(--fade)}`,
      '0.8'
    ]
  ]) {
    for (const preserved of [false, true]) {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        namingMode: 'production'
      });
      const result = session.replaceStylesheet({
        id: '/project/Card.gss',
        source: source + (preserved ? '.badge{border-inline-start:solid}' : '')
      });
      assert.equal(result.module?.compilationMode, 'atomic');
      assert.deepEqual(
        result.diagnostics.map((d) => d.code),
        []
      );
      const classes = result.module.scopeSchema.exports.card.selfClassName;
      await page.setContent(
        `<style>${source}</style><style>${session.finalize().css}</style>` +
          `<div class="card"></div><div class="${classes}"></div><div></div>`
      );
      assert.deepEqual(
        await page
          .locator('div')
          .evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity)),
        [expected, expected, '1'],
        `${result.module.compilationMode}: ${source} (native, generated, unmatched)`
      );
    }
  }
}

export async function checkDeclarationFallback(browser) {
  const page = await browser.newPage();
  const cases = [
    [
      'unsupported-shorthand',
      'background-color:red;background:gss-unsupported(white)',
      { backgroundColor: 'rgb(255, 0, 0)' }
    ],
    [
      'invalid-at-computed-time',
      'background-color:red;background:var(--missing)',
      { backgroundColor: 'rgba(0, 0, 0, 0)' }
    ],
    ['last-supported', 'display:block;display:flex', { display: 'flex' }],
    ['reverse-order', 'display:flex;display:block', { display: 'block' }],
    [
      'interleaved',
      'display:block;color:red;display:flex',
      { display: 'flex', color: 'rgb(255, 0, 0)' }
    ],
    [
      'interleaved-reverse',
      'display:flex;color:red;display:block',
      { display: 'block', color: 'rgb(255, 0, 0)' }
    ],
    [
      'nbsp-shorthand-last',
      'margin-left:9px;margin:1px\u00a02px!important',
      { marginTop: '0px', marginLeft: '9px' }
    ],
    [
      'nbsp-shorthand-first',
      'margin:1px\u00a02px;margin-left:9px',
      { marginTop: '0px', marginLeft: '9px' }
    ],
    [
      'css-space-list',
      'margin-left:9px;margin:1px\t2px\f3px',
      { marginTop: '1px', marginLeft: '2px', marginBottom: '3px' }
    ],
    [
      'nbsp-fallback',
      'margin-left:9px;margin:5px;margin:1px\u00a02px',
      { marginTop: '5px', marginLeft: '5px' }
    ],
    [
      'nbsp-invalid-alternatives',
      'margin-left:9px;margin:1px\u00a02px;margin:\u00a03px',
      { marginTop: '0px', marginLeft: '9px' }
    ],
    [
      'nbsp-interleaved',
      'margin:3px;margin-left:9px;margin:1px\u00a02px',
      { marginTop: '3px', marginLeft: '9px' }
    ],
    [
      'nbsp-pending',
      '--space:4px\u00a0;margin-left:9px;margin:var(--space)',
      { marginTop: '0px', marginLeft: '0px' }
    ],
    [
      'nbsp-variable-name',
      '--my\u00a0space:7px;margin-left:9px;margin:var(--my\u00a0space)',
      { marginTop: '7px', marginLeft: '7px' }
    ],
    [
      'four-side-distribution',
      'margin:1px 2px 3px;margin-left:9px',
      { marginTop: '1px', marginRight: '2px', marginBottom: '3px', marginLeft: '9px' }
    ],
    [
      'two-end-distribution',
      'margin-inline-start:9px;margin-inline:2px 7px',
      { marginLeft: '2px', marginRight: '7px' }
    ],
    [
      'parse-invalid-padding',
      'padding-left:9px;padding:3px -2px',
      { paddingTop: '4px', paddingLeft: '9px' }
    ],
    [
      'computed-invalid-padding',
      'padding-left:9px;padding:var(--missing)',
      { paddingTop: '0px', paddingLeft: '0px' }
    ],
    [
      'interleaved-shorthand',
      'margin:1px;margin-left:9px;margin:2px',
      { marginTop: '2px', marginLeft: '2px' }
    ],
    [
      'interleaved-unsupported',
      'margin:1px;margin-left:9px;margin:gss-unsupported',
      { marginTop: '1px', marginLeft: '9px' }
    ],
    [
      'interleaved-computed',
      'margin:1px;margin-left:9px;margin:var(--missing)',
      { marginTop: '0px', marginLeft: '0px' }
    ],
    [
      'interleaved-important',
      'margin:1px!important;margin-left:9px;margin:gss-unsupported!important',
      { marginTop: '1px', marginLeft: '1px' }
    ],
    [
      'interleaved-middle-important',
      'margin:1px;margin-left:9px!important;margin:2px',
      { marginTop: '2px', marginLeft: '9px' }
    ],
    [
      'offset-invalid-syntax',
      'offset:none;offset-distance:30px;offset:bogus',
      { offsetDistance: '30px', offsetPath: 'none' }
    ],
    [
      'offset-invalid-variable',
      'offset:none;offset-distance:30px;offset:var(--missing)',
      { offsetDistance: '0px', offsetPath: 'none' }
    ],
    [
      'container-invalid-syntax',
      'container:card / size;container-type:inline-size;container:card / bogus',
      { containerName: 'card', containerType: 'inline-size' }
    ],
    [
      'container-invalid-variable',
      'container:card / size;container-type:inline-size;container:var(--missing)',
      { containerName: 'none', containerType: 'normal' }
    ],
    ['unsupported-last', 'color:rgb(12,34,56);color:gss-unsupported', { color: 'rgb(12, 34, 56)' }],
    ['computed-invalid', 'color:red;color:var(--missing)', { color: 'rgb(0, 0, 0)' }],
    [
      'importance',
      'color:red!important;color:blue!important;color:green',
      { color: 'rgb(0, 0, 255)' }
    ],
    [
      'shorthand',
      'margin:1px;margin:gss-unsupported;margin-left:3px',
      { marginTop: '1px', marginLeft: '3px' }
    ]
  ];
  const results = [];
  try {
    await checkWholeCustomPropertyName(page);
    await checkKeyframeCustomPropertyNames(page);
    await checkAuthoredAnimationNames(page);
    await checkExternalEdges(page);
    await checkEscapedLeadingDash(page);
    await checkCustomPropertyNames(page);
    await checkOverlappingWrites(page);
    await checkMixedCustomPropertySlots(page);
    await checkDeclarationPriority(page);
    await checkEscapedGridLine(page);
    for (const [name, declarations, expected] of cases) {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        namingMode: 'production'
      });
      const source = `.box { ${declarations} }`;
      const result = session.replaceStylesheet({ id: '/project/a.gss', source });
      if (!result.committed) {
        throw new Error(JSON.stringify(result.diagnostics));
      }
      const css = session.finalize().css;
      const classes = result.module.scopeSchema.exports.box.selfClassName;
      await page.setContent(`<style>body{color:black}div{box-sizing:border-box;width:140px;height:32px;padding:4px}
        .native { ${declarations} } ${css}</style>
        <div id="native" class="native">fallback</div><div id="atomic" class="${classes}">fallback</div>`);
      const readings = await page.evaluate(
        (properties) =>
          Object.fromEntries(
            ['native', 'atomic'].map((id) => [
              id,
              Object.fromEntries(
                properties.map((property) => [
                  property,
                  getComputedStyle(document.getElementById(id))[property]
                ])
              )
            ])
          ),
        Object.keys(expected)
      );
      const native = PNG.sync.read(await page.locator('#native').screenshot());
      const atomic = PNG.sync.read(await page.locator('#atomic').screenshot());
      const pixelsEqual =
        native.width === atomic.width &&
        native.height === atomic.height &&
        native.data.equals(atomic.data);
      results.push({
        name,
        source,
        css,
        classes,
        expected,
        ...readings,
        pixelsEqual,
        passed:
          pixelsEqual &&
          JSON.stringify(readings.native) === JSON.stringify(expected) &&
          JSON.stringify(readings.atomic) === JSON.stringify(expected)
      });
    }
    const transform =
      'translate:10px;rotate:90deg;scale:2;transform-box:fill-box;transform:translateX(3px)';
    for (const reverse of [false, true]) {
      const offset = 'offset:var(--motion)',
        distance = 'offset-distance:30px';
      const marker = 'marker:url(#arrow)',
        end = 'marker-end:none';
      const source =
        `.shape:global(.active){${transform};${reverse ? distance + ';' + offset : offset + ';' + distance}}` +
        `.edge:global(.active){${reverse ? end + ';' + marker : marker + ';' + end}}`;
      const session = createGssCompilerSession({
        projectRoot: '/project',
        namingMode: 'production'
      });
      const update = session.replaceStylesheet({ id: '/project/Geometry.gss', source });
      if (!update.committed || update.module.compilationMode !== 'atomic') {
        throw new Error(JSON.stringify(update.diagnostics));
      }
      const { shape, edge } = update.module.scopeSchema.exports;
      for (const [css, box, line] of [
        [source.replaceAll(':global(.active)', '.active'), 'shape', 'edge'],
        [session.finalize().css, shape.selfClassName, edge.selfClassName]
      ]) {
        await page.setContent(`<style>${css}</style><div class="${box} active" style='width:20px;height:10px;--motion:path("M0 0 L100 0")'></div>
          <svg width="100" height="20" style="background:white"><defs><marker id="arrow" viewBox="0 0 6 6" markerWidth="6" markerHeight="6" refX="3" refY="3"><rect width="6" height="6" fill="red"/></marker></defs>
          <polyline class="${line} active" points="10,10 50,10 90,10" fill="none" stroke="black"/></svg>`);
        const actual = await page.locator('div').evaluate((el) => {
          const s = getComputedStyle(el),
            rect = el.getBoundingClientRect();
          return [
            s.translate,
            s.rotate,
            s.scale,
            s.transformBox,
            s.transform,
            s.offsetDistance,
            Number(rect.width.toFixed(3)),
            Number(rect.height.toFixed(3))
          ];
        });
        const expected = [
          '10px',
          '90deg',
          '2',
          'fill-box',
          'matrix(1, 0, 0, 1, 3, 0)',
          reverse ? '0px' : '30px',
          20,
          40
        ];
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          throw new Error(`${source}: ${JSON.stringify(actual)}`);
        }
        const svg = PNG.sync.read(await page.locator('svg').screenshot());
        for (const x of [10, 50, 90]) {
          const index = 4 * (8 * svg.width + x);
          const expectedRgb = x === 90 && !reverse ? '255,255,255' : '255,0,0';
          if (svg.data.subarray(index, index + 3).join(',') !== expectedRgb) {
            throw new Error(`Wrong marker at ${x}: ${source}`);
          }
        }
      }
    }
    // Both rules may match. Check the interleaved shorthand's unopposed top as well as the contested left.
    for (const reverse of [false, true]) {
      const a = '.box[a]{margin:1px;margin-left:9px;margin:gss-unsupported}',
        b = '.box[b]{margin-left:3px}';
      const source = reverse ? b + a : a + b;
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const update = session.replaceStylesheet({ id: '/project/Conditional.gss', source });
      if (!update.committed) {
        throw new Error(JSON.stringify(update.diagnostics));
      }
      const classes = update.module.scopeSchema.exports.box.selfClassName;
      await page.setContent(
        `<style>${source}${session.finalize().css}</style>` +
          ['box', classes]
            .map((c) =>
              ['', 'a', 'b', 'a b'].map((attrs) => `<div class="${c}" ${attrs}></div>`).join('')
            )
            .join('')
      );
      const actual = await page.locator('div').evaluateAll((nodes) =>
        nodes.map((n) => {
          const s = getComputedStyle(n);
          return [s.marginTop, s.marginLeft];
        })
      );
      const expected = [
        ['0px', '0px'],
        ['1px', '9px'],
        ['0px', '3px'],
        ['1px', reverse ? '9px' : '3px']
      ];
      if (JSON.stringify(actual) !== JSON.stringify([...expected, ...expected])) {
        throw new Error(`${source}: ${JSON.stringify(actual)}`);
      }
    }
    // Same originating element, independent pseudo-element cascade. Observe both with and without a matching child.
    for (const reverse of [false, true]) {
      const local =
        '.box{display:block;color:red;display:flex;margin:1px;margin-left:9px;margin:gss-unsupported}';
      const other =
        '.box::before{content:"•";margin-left:17px}.box:has(> .child){padding-left:7px}';
      const source = reverse ? other + local : local + other;
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const update = session.replaceStylesheet({ id: '/project/Mixed.gss', source });
      if (!update.committed) {
        throw new Error(JSON.stringify(update.diagnostics));
      }
      const { box, child } = update.module.scopeSchema.exports;
      await page.setContent(
        `<style>${source}${session.finalize().css}</style>` +
          [
            ['box', 'child'],
            [box.selfClassName, child.selfClassName]
          ]
            .map(
              ([b, c]) =>
                `<div class="${b}"></div><div class="${b}"><span class="${c}"></span></div>`
            )
            .join('')
      );
      const actual = await page.locator('div').evaluateAll((nodes) =>
        nodes.map((n) => {
          const s = getComputedStyle(n),
            p = getComputedStyle(n, '::before');
          return [
            s.display,
            s.color,
            s.marginTop,
            s.marginLeft,
            p.marginLeft,
            p.content,
            s.paddingLeft
          ];
        })
      );
      const common = ['flex', 'rgb(255, 0, 0)', '1px', '9px', '17px', '"•"'];
      const expected = ['0px', '7px', '0px', '7px'].map((padding) => [...common, padding]);
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(`${source}: ${JSON.stringify(actual)}`);
      }
    }
    // Compose two scopes on one host. Only ::before competes; the host and ::after keep their own margins.
    for (const [last, top, left] of [
      ['2px', '2px', '2px'],
      ['gss-unsupported', '1px', '9px'],
      ['var(--missing)', '0px', '0px']
    ]) {
      for (const reverse of [false, true]) {
        const a = `.a::before{margin:1px;margin-left:9px;margin:${last}}`,
          b = '.b::before{margin-left:3px}';
        const source =
          '.host{margin-left:11px}.host::before{content:"b"}.host::after{content:"a";margin-left:17px}' +
          (reverse ? b + a : a + b);
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production'
        });
        const update = session.replaceStylesheet({ id: '/project/Pseudo.gss', source });
        if (!update.committed) {
          throw new Error(JSON.stringify(update.diagnostics));
        }
        const scopes = update.module.scopeSchema.exports;
        const combinations = [['host'], ['host', 'a'], ['host', 'b'], ['host', 'a', 'b']];
        await page.setContent(
          `<style>${source}${session.finalize().css}</style>` +
            [false, true]
              .map((compiled) =>
                combinations
                  .map(
                    (names) =>
                      `<div class="${names.map((n) => (compiled ? scopes[n].selfClassName : n)).join(' ')}"></div>`
                  )
                  .join('')
              )
              .join('')
        );
        const actual = await page.locator('div').evaluateAll((nodes) =>
          nodes.map((n) => {
            const before = getComputedStyle(n, '::before');
            return [
              before.marginTop,
              before.marginLeft,
              getComputedStyle(n).marginLeft,
              getComputedStyle(n, '::after').marginLeft
            ];
          })
        );
        const expected = [
          ['0px', '0px'],
          [top, left],
          ['0px', '3px'],
          [top, reverse ? left : '3px']
        ].map((pair) => [...pair, '11px', '17px']);
        if (JSON.stringify(actual) !== JSON.stringify([...expected, ...expected])) {
          throw new Error(`${source}: ${JSON.stringify(actual)}`);
        }
      }
    }
    // The children supply witnesses; only their host receives the writes. Check a list, a conjunction, and their native tie.
    for (const [last, top, left] of [
      ['2px', '2px', '2px'],
      ['gss-unsupported', '1px', '9px'],
      ['var(--missing)', '0px', '0px']
    ]) {
      for (const reverse of [false, true]) {
        const a = `.box:has(> .a, > .b){margin:1px;margin-left:9px;margin:${last}}`;
        const b = '.box:has(> .c){margin-left:3px}';
        const source = (reverse ? b + a : a + b) + '.box:has(> .a):has(> .b){padding-top:7px}';
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production'
        });
        const update = session.replaceStylesheet({ id: '/project/Observed.gss', source });
        if (!update.committed) {
          throw new Error(JSON.stringify(update.diagnostics));
        }
        const sets = ['', 'a', 'b', 'c', 'ab', 'abc'];
        const scopes = update.module.scopeSchema.exports;
        await page.setContent(
          `<style>${source}${session.finalize().css}</style>` +
            [false, true]
              .map((compiled) => {
                const cls = (n) => (compiled ? scopes[n].selfClassName : n);
                return sets
                  .map(
                    (set) =>
                      `<div class="${cls('box')}">${[...set].map((n) => `<i class="${cls(n)}"></i>`).join('')}</div>`
                  )
                  .join('');
              })
              .join('')
        );
        const actual = await page.locator('div').evaluateAll((nodes) =>
          nodes.map((n) => {
            const s = getComputedStyle(n);
            return [
              s.marginTop,
              s.marginLeft,
              s.paddingTop,
              [...n.children].every((child) => getComputedStyle(child).marginLeft === '0px')
            ];
          })
        );
        const expected = [
          ['0px', '0px', '0px'],
          [top, left, '0px'],
          [top, left, '0px'],
          ['0px', '3px', '0px'],
          [top, left, '7px'],
          [top, reverse ? left : '3px', '7px']
        ].map((row) => [...row, true]);
        if (JSON.stringify(actual) !== JSON.stringify([...expected, ...expected])) {
          throw new Error(`${source}: ${JSON.stringify(actual)}`);
        }
      }
    }
    // A weaker base cannot lift just the attribute side of a specificity tie with :has().
    for (const [writes, top, left] of [
      ['margin-left:9px', '0px', '9px'],
      ['margin:1px;margin-left:9px;margin:gss-unsupported', '1px', '9px'],
      ['margin:1px;margin-left:9px;margin:var(--missing)', '0px', '0px'],
      ['margin:1px;margin-left:9px;margin:2px', '2px', '2px']
    ]) {
      for (const reverse of [false, true]) {
        const local = '.box[x]{margin-left:4px}',
          observed = `.box:has(> .child){${writes}}`;
        const source = '.box{margin-left:5px}' + (reverse ? observed + local : local + observed);
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production'
        });
        const update = session.replaceStylesheet({ id: '/project/Tie.gss', source });
        if (!update.committed) {
          throw new Error(JSON.stringify(update.diagnostics));
        }
        const { box, child } = update.module.scopeSchema.exports;
        await page.setContent(
          `<style>${source}${session.finalize().css}</style>` +
            [
              ['box', 'child'],
              [box.selfClassName, child.selfClassName]
            ]
              .map(([b, c]) =>
                ['', 'x']
                  .flatMap((attr) =>
                    ['', `<i class="${c}"></i>`].map(
                      (inner) => `<div class="${b}" ${attr}>${inner}</div>`
                    )
                  )
                  .join('')
              )
              .join('')
        );
        const actual = await page.locator('div').evaluateAll((nodes) =>
          nodes.map((n) => {
            const s = getComputedStyle(n);
            return [s.marginTop, s.marginLeft];
          })
        );
        const expected = [
          ['0px', '5px'],
          [top, left],
          ['0px', '4px'],
          [top, reverse ? '4px' : left]
        ];
        if (JSON.stringify(actual) !== JSON.stringify([...expected, ...expected])) {
          throw new Error(`${source}: ${JSON.stringify(actual)}`);
        }
      }
    }
    // The space before :global changes which node receives every declaration, not the fallback order.
    for (const space of ['', ' ']) {
      for (const [writes, top, left] of [
        ['margin:1px;margin-left:9px;margin:2px', '2px', '2px'],
        ['margin:2px;margin-left:9px;margin:1px', '1px', '1px'],
        ['margin:1px;margin-left:9px;margin:gss-unsupported', '1px', '9px'],
        ['margin:1px;margin-left:9px;margin:var(--missing)', '0px', '0px'],
        ['margin:1px;margin-left:9px!important;margin:2px', '2px', '9px']
      ]) {
        const source = `.editor${space}:global(.active){${writes}}`;
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production'
        });
        const update = session.replaceStylesheet({ id: '/project/External.gss', source });
        if (!update.committed) {
          throw new Error(JSON.stringify(update.diagnostics));
        }
        const anchor = update.module.scopeSchema.exports.editor.selfClassName;
        await page.setContent(
          `<style>.editor${space}.active{${writes}}${session.finalize().css}</style>` +
            ['editor', anchor]
              .map(
                (c) =>
                  `<div class="${c} active"><i class="active"></i></div><div class="${c}"><i></i></div><div class="active"><i class="active"></i></div>`
              )
              .join('')
        );
        const actual = await page.locator('div, i').evaluateAll((nodes) =>
          nodes.map((n) => {
            const s = getComputedStyle(n);
            return [s.marginTop, s.marginLeft];
          })
        );
        const zero = ['0px', '0px'],
          hit = [top, left];
        const expected = [space ? zero : hit, space ? hit : zero, zero, zero, zero, zero];
        if (JSON.stringify(actual) !== JSON.stringify([...expected, ...expected])) {
          throw new Error(`${source}: ${JSON.stringify(actual)}`);
        }
      }
    }
    // External classes may co-occur; neither the anchor nor its DOM distance breaks a native tie.
    for (const [aSpace, bSpace] of [
      [' ', ' '],
      ['', ''],
      ['', ' ']
    ]) {
      for (const reverse of [false, true]) {
        for (const [last, top, left, qualifier] of [
          ['gss-unsupported', '1px', '9px', ''],
          ['2px', '2px', '2px', ''],
          ['var(--missing)', '0px', '0px', ''],
          ['2px', '2px', '2px', '.strong']
        ]) {
          const a = `.editor${aSpace}:global(.a){margin:1px;margin-left:9px;margin:${last}}`;
          const b = `.editor${bSpace}:global(.b${qualifier}){margin-left:3px}`;
          const source = reverse ? b + a : a + b;
          const session = createGssCompilerSession({
            projectRoot: '/project',
            namingMode: 'production'
          });
          const update = session.replaceStylesheet({ id: '/project/Competing.gss', source });
          if (!update.committed) {
            throw new Error(JSON.stringify(update.diagnostics));
          }
          const anchor = update.module.scopeSchema.exports.editor.selfClassName;
          const native = source.replaceAll(/:global\(([^)]+)\)/g, '$1');
          await page.setContent(
            `<style>${native}${session.finalize().css}</style>` +
              ['editor', anchor]
                .map(
                  (c) =>
                    `<section class="${c}">${['', 'a', 'b strong', 'a b strong'].map((state) => `<i class="${c} ${state}"></i>`).join('')}</section>`
                )
                .join('')
          );
          const actual = await page.locator('i').evaluateAll((nodes) =>
            nodes.map((n) => {
              const s = getComputedStyle(n);
              return [s.marginTop, s.marginLeft];
            })
          );
          const expected = [
            ['0px', '0px'],
            [top, left],
            ['0px', '3px'],
            [top, !reverse || qualifier ? '3px' : left]
          ];
          if (JSON.stringify(actual) !== JSON.stringify([...expected, ...expected])) {
            throw new Error(`${source}: ${JSON.stringify(actual)}`);
          }
        }
      }
    }
    // Separate stylesheets: the native control must not establish layer order for the compiler output.
    for (const bLayer of ['theme', '']) {
      for (const reverse of [false, true]) {
        for (const important of ['', '!important']) {
          const a = `@layer base{.editor:global(.a){margin:1px${important};margin-left:9px${important};margin:gss-unsupported${important}}}`;
          const bRule = `.editor :global(.b){margin-left:3px${important}}`;
          const b = bLayer ? `@layer ${bLayer}{${bRule}}` : bRule;
          const source = reverse ? b + a : a + b;
          const session = createGssCompilerSession({
            projectRoot: '/project',
            namingMode: 'production',
            layers: ['base', 'theme']
          });
          const update = session.replaceStylesheet({ id: '/project/ExternalLayers.gss', source });
          if (!update.committed) {
            throw new Error(JSON.stringify(update.diagnostics));
          }
          const expected = [
            ['0px', '0px'],
            ['1px', '9px'],
            ['0px', '3px'],
            ['1px', important ? '9px' : '3px']
          ];
          for (const [css, anchor] of [
            ['@layer base, theme;' + source.replaceAll(/:global\(([^)]+)\)/g, '$1'), 'editor'],
            [session.finalize().css, update.module.scopeSchema.exports.editor.selfClassName]
          ]) {
            await page.setContent(
              `<style>${css}</style><section class="${anchor}">${['', 'a', 'b', 'a b'].map((state) => `<i class="${anchor} ${state}"></i>`).join('')}</section>`
            );
            const actual = await page.locator('i').evaluateAll((nodes) =>
              nodes.map((n) => {
                const s = getComputedStyle(n);
                return [s.marginTop, s.marginLeft];
              })
            );
            if (JSON.stringify(actual) !== JSON.stringify(expected)) {
              throw new Error(`${source}: ${JSON.stringify(actual)}`);
            }
          }
        }
      }
    }
    // The reference follows project query order, not GSS source order. Width and height can match independently.
    for (const reverseQueryOrder of [false, true]) {
      for (const reverseSource of [false, true]) {
        const width = '(min-width: 600px)',
          height = '(min-height: 500px)',
          supports = '(display: grid)';
        const a = `@media ${width}{.editor:global(.active){margin:1px;margin-left:9px;margin:gss-unsupported}}`;
        const b = `@media ${height}{@supports ${supports}{.editor :global(.tag){margin-left:3px}}}`;
        const nativeA = a.replace(':global(.active)', '.active'),
          nativeB = b.replace(':global(.tag)', '.tag');
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production',
          conditions: {
            media: reverseQueryOrder ? [height, width] : [width, height],
            supports: [supports]
          }
        });
        const update = session.replaceStylesheet({
          id: '/project/ExternalQueries.gss',
          source: reverseSource ? b + a : a + b
        });
        if (!update.committed) {
          throw new Error(JSON.stringify(update.diagnostics));
        }
        for (const [css, anchor] of [
          [reverseQueryOrder ? nativeB + nativeA : nativeA + nativeB, 'editor'],
          [session.finalize().css, update.module.scopeSchema.exports.editor.selfClassName]
        ]) {
          await page.setContent(
            `<style>${css}</style><section class="${anchor}"><i class="${anchor} active tag"></i></section>`
          );
          for (const [w, h, top, left] of [
            [400, 400, '0px', '0px'],
            [700, 400, '1px', '9px'],
            [400, 600, '0px', '3px'],
            [700, 600, '1px', reverseQueryOrder ? '9px' : '3px']
          ]) {
            await page.setViewportSize({ width: w, height: h });
            const actual = await page
              .locator('i')
              .evaluate((n) => [getComputedStyle(n).marginTop, getComputedStyle(n).marginLeft]);
            if (actual[0] !== top || actual[1] !== left) {
              throw new Error(`External queries at ${w}x${h}: ${actual} vs ${top},${left}`);
            }
          }
        }
      }
    }
    // Only the owned node with the external class gets the refinement, even when its child also has the class.
    for (const reverse of [false, true]) {
      for (const important of ['', '!important']) {
        const base = `.editor{margin:1px;margin-left:7px${important};margin:gss-unsupported}`;
        const active = '.editor:global(.active){margin:3px;margin-left:9px;margin:gss-unsupported}';
        const source = reverse ? active + base : base + active;
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production'
        });
        const update = session.replaceStylesheet({ id: '/project/MixedExternal.gss', source });
        if (!update.committed) {
          throw new Error(JSON.stringify(update.diagnostics));
        }
        const expected = [
          ['1px', '7px'],
          ['0px', '0px'],
          ['3px', important ? '7px' : '9px'],
          ['0px', '0px']
        ];
        for (const [css, c] of [
          [source.replace(':global(.active)', '.active'), 'editor'],
          [session.finalize().css, update.module.scopeSchema.exports.editor.selfClassName]
        ]) {
          await page.setContent(
            `<style>${css}</style><div class="${c}"><i class="active"></i></div><div class="${c} active"></div><div class="active"></div>`
          );
          const actual = await page.locator('div, i').evaluateAll((nodes) =>
            nodes.map((n) => {
              const s = getComputedStyle(n);
              return [s.marginTop, s.marginLeft];
            })
          );
          if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            throw new Error(`${source}: ${JSON.stringify(actual)}`);
          }
        }
      }
    }
    // Drive real focus; a weak base must not lift the focus rule past an equally strong external class.
    for (const reverse of [false, true]) {
      for (const extra of ['', '.strong']) {
        const local = '.editor:focus{margin-left:4px}',
          ext = `.editor:global(.active${extra}){margin:1px;margin-left:9px;margin:gss-unsupported}`;
        const source = '.editor{margin-left:5px}' + (reverse ? ext + local : local + ext);
        const session = createGssCompilerSession({
          projectRoot: '/project',
          namingMode: 'production'
        });
        const update = session.replaceStylesheet({ id: '/project/FocusExternal.gss', source });
        if (!update.committed) {
          throw new Error(JSON.stringify(update.diagnostics));
        }
        for (const [css, c] of [
          [source.replace(`:global(.active${extra})`, `.active${extra}`), 'editor'],
          [session.finalize().css, update.module.scopeSchema.exports.editor.selfClassName]
        ]) {
          await page.setContent(
            `<style>${css}</style><div tabindex="0" class="${c}"></div><div tabindex="0" class="${c} active strong"></div>`
          );
          for (const index of [0, 1]) {
            await page.locator('div').nth(index).focus();
            const actual = await page
              .locator('div')
              .evaluateAll((nodes) =>
                nodes.map((n) => [getComputedStyle(n).marginTop, getComputedStyle(n).marginLeft])
              );
            const expected =
              index === 0
                ? [
                    ['0px', '4px'],
                    ['1px', '9px']
                  ]
                : [
                    ['0px', '5px'],
                    ['1px', reverse && !extra ? '4px' : '9px']
                  ];
            if (JSON.stringify(actual) !== JSON.stringify(expected)) {
              throw new Error(`${source}: ${JSON.stringify(actual)}`);
            }
          }
        }
      }
    }
    // A name-only shorthand resets type, so its position can switch a descendant query on or off.
    for (const [declarations, type] of [
      ['container:card;container-type:inline-size', 'inline-size'],
      ['container-type:inline-size;container:card', 'normal'],
      ['container-type:inline-size!important;container:card', 'inline-size']
    ]) {
      const query = 'card (min-width: 200px)';
      const source = `.box{${declarations}}@container ${query}{.leaf{opacity:.5}}`;
      const session = createGssCompilerSession({
        projectRoot: '/project',
        namingMode: 'production',
        conditions: { container: [query] }
      });
      const update = session.replaceStylesheet({ id: '/project/Container.gss', source });
      if (!update.committed || update.module.compilationMode !== 'atomic') {
        throw new Error(JSON.stringify(update.diagnostics));
      }
      const { box, leaf } = update.module.scopeSchema.exports;
      for (const [css, parent, child] of [
        [source, 'box', 'leaf'],
        [session.finalize().css, box.selfClassName, leaf.selfClassName]
      ]) {
        await page.setContent(
          `<style>${css}</style>` +
            [160, 240]
              .map(
                (width) =>
                  `<div class="${parent}" style="width:${width}px"><i class="${child}"></i></div>`
              )
              .join('')
        );
        const values = await page
          .locator('div')
          .evaluateAll((nodes) =>
            nodes.map((el) => [
              getComputedStyle(el).containerName,
              getComputedStyle(el).containerType,
              getComputedStyle(el.firstElementChild).opacity
            ])
          );
        const expected = [
          ['card', type, '1'],
          ['card', type, type === 'normal' ? '1' : '0.5']
        ];
        if (JSON.stringify(values) !== JSON.stringify(expected)) {
          throw new Error(`${source}: ${JSON.stringify(values)}`);
        }
      }
    }
    // The local ordered fallback must keep effective writes like order alongside unknown future-paint.
    for (const reverse of [false, true]) {
      const session = createGssCompilerSession({ projectRoot: '/project' });
      const sized = 'container-type:size;',
        reset = 'container:card / inline-size;';
      const shallow = '.button{background-color:blue;padding-top:7px;order:1}';
      const deep = `.panel .button{background:var(--paint);order:4;future-paint:1;${reverse ? reset + sized : sized + reset}}`;
      const update = session.replaceStylesheet({
        id: '/project/Owned.gss',
        source: reverse ? deep + shallow : shallow + deep
      });
      if (!update.committed || update.module.compilationMode !== 'atomic') {
        throw new Error(JSON.stringify(update.diagnostics));
      }
      const { button, panel } = update.module.scopeSchema.exports,
        css = session.finalize().css;
      if (!css.includes('future-paint: 1;')) {
        throw new Error('Unknown declaration was lost');
      }
      await page.setContent(`<style>body{--paint:red}${css}</style><button class="${panel.targets.button.selfClassName}"></button>
        <section class="${panel.selfClassName}"><button class="${button.selfClassName}"></button></section>`);
      const actual = await page.locator('button').evaluateAll((nodes) =>
        nodes.map((n) => {
          const s = getComputedStyle(n);
          return [s.backgroundColor, s.paddingTop, s.order, s.containerType];
        })
      );
      if (
        JSON.stringify(actual) !==
        JSON.stringify([
          ['rgb(255, 0, 0)', '7px', '4', reverse ? 'size' : 'inline-size'],
          ['rgb(0, 0, 255)', '7px', '1', 'normal']
        ])
      ) {
        throw new Error(JSON.stringify(actual));
      }
    }
    // A compatibility expansion can also force fallback without any unknown authored property.
    for (const deepLast of [false, true]) {
      const session = createGssCompilerSession({
        projectRoot: '/project',
        compatibilityTargetStages: [{ safari: '6.0' }]
      });
      const shallow = '.button{flex-direction:row;padding-top:7px}',
        deep = '.panel .button{flex-direction:column}';
      const update = session.replaceStylesheet({
        id: '/project/Legacy.gss',
        source: deepLast ? shallow + deep : deep + shallow
      });
      if (!update.committed) {
        throw new Error(JSON.stringify(update.diagnostics));
      }
      const { panel, button } = update.module.scopeSchema.exports;
      await page.setContent(`<style>button{padding:0}${session.finalize().css}</style>
        <button class="${panel.targets.button.selfClassName}"></button><div class="${panel.selfClassName}"><button class="${button.selfClassName}"></button></div>`);
      const actual = await page.locator('button').evaluateAll((nodes) =>
        nodes.map((n) => {
          const s = getComputedStyle(n);
          return [s.flexDirection, s.paddingTop];
        })
      );
      if (
        JSON.stringify(actual) !==
        JSON.stringify([
          ['column', '7px'],
          ['row', '7px']
        ])
      ) {
        throw new Error(`Compatibility scope binding: ${JSON.stringify(actual)}`);
      }
    }
    // Corrupt the actual output; the independently written expected values must detect both faults.
    const lost = results.find((result) => result.name === 'unsupported-last');
    const ordered = results.find((result) => result.name === 'last-supported');
    const lostCss = lost.css.replace(/color: rgb\(12,\s*34,\s*56\);/, '');
    const reorderedCss = ordered.css.replace(
      'display: block;\n  display: flex;',
      'display: flex;\n  display: block;'
    );
    if (lostCss === lost.css || reorderedCss === ordered.css) {
      throw new Error('Fallback controls did not alter the intended output.');
    }
    await page.setContent(`<style>body{color:black}${lostCss}${reorderedCss}</style>
      <div id="lost" class="${lost.classes}">fallback</div><div id="reordered" class="${ordered.classes}">fallback</div>`);
    const controls = await page.evaluate(() => ({
      lostFallback: getComputedStyle(document.getElementById('lost')).color !== 'rgb(12, 34, 56)',
      reordered: getComputedStyle(document.getElementById('reordered')).display !== 'flex'
    }));
    return {
      detected:
        results.every((result) => result.passed) && controls.lostFallback && controls.reordered,
      results,
      controls
    };
  } finally {
    await page.close();
  }
}

async function checkOverlappingWrites(page) {
  const source = `.item {
    columns: var(--columns, 2); column-height: 20px; column-wrap: nowrap;
    corner-top-left-shape: bevel; corner-top-shape: round;
    background-blend-mode: multiply; background: var(--paint, red);
    border-spacing: 2px; -webkit-border-horizontal-spacing: 5px;
    mask-position: 2px 3px; -webkit-mask-position-x: 7px;
    transform: none; -webkit-transform: translateX(5px);
    writing-mode: horizontal-tb; -webkit-writing-mode: vertical-rl;
    --inset: var(--space, 1px 2px); padding: var(--inset); padding-left: calc(var(--edge, 2px) + 1px);
    margin-left: 5px; margin: var(--space, 4px);
  }`;
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const result = session.replaceStylesheet({ id: '/p/Item.gss', source });
  assert.deepEqual(result.diagnostics, []);
  const classes = result.module.scopeSchema.exports.item.selfClassName;
  for (const [css, cls] of [
    [source, 'item'],
    [session.finalize().css, classes]
  ]) {
    await page.setContent(`<style>${css}</style><div class="${cls}">item</div>`);
    for (const [variables, expected] of [
      ['', ['2', 'rgb(255, 0, 0)', '1px', '3px', '4px']],
      [
        '--space:6px 8px;--edge:10px;--columns:3;--paint:blue',
        ['3', 'rgb(0, 0, 255)', '6px', '11px', '8px']
      ],
      ['--space:var(--space);--edge:invalid', ['2', 'rgb(255, 0, 0)', '1px', '0px', '4px']],
      ['--space:invalid', ['2', 'rgb(255, 0, 0)', '0px', '3px', '0px']]
    ]) {
      const actual = await page.locator('div').evaluate((el, vars) => {
        el.style.cssText = vars;
        const s = getComputedStyle(el);
        return [
          s.columnCount,
          s.backgroundColor,
          s.paddingTop,
          s.paddingLeft,
          s.marginLeft,
          s.columnHeight,
          s.columnWrap,
          s.cornerTopLeftShape,
          s.backgroundBlendMode,
          s.borderSpacing,
          s.maskPosition,
          s.writingMode,
          s.transform
        ];
      }, variables);
      assert.deepEqual(
        actual,
        [
          ...expected,
          '20px',
          'nowrap',
          'round',
          'multiply',
          '5px 2px',
          '7px 3px',
          'vertical-rl',
          'matrix(1, 0, 0, 1, 5, 0)'
        ],
        `${variables} in ${css}`
      );
    }
  }
}
