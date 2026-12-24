import assert from 'node:assert/strict';
import { createGssCompilerSession } from '@gss-l/compiler';

export async function checkCurrentConditions(browser) {
  await checkImportsLayersAndScope(browser);
  await checkLocalClassPriority(browser);
  await checkPreservedLocalOrder(browser);
  await checkLocalClassWeight(browser);
  await checkAnonymousLayers(browser);
  await checkStaticLayerOrderAndResets(browser);
  await checkScopeMarkers(browser);
  await checkModuleOrderIndependence(browser);
  await checkInterleavedMedia(browser);
  await checkMixedQueries(browser);
  await checkContainerStyleComments(browser);
  await checkConditionalResources(browser);
  await checkExternalEscapedOpacity(browser);
  await checkExternalOrder(browser);
  await checkStyleRuleLists(browser);
  await checkSvgGeometry(browser);
  await checkCompoundMarkers(browser);
  await checkDeepClassReferences(browser);
  await checkSourceComposition(browser);
  await checkRepeatedSources(browser);
  await checkDynamicFunctions(browser);
  await checkHasListAgainstSibling(browser);
  await checkHasListValidity(browser);
  await checkObservedAnchors(browser);
  await checkShadowSelectors(browser);
  await checkNativeAttributeSubjects(browser);
  await checkNestedAttributeSubjects(browser);
  await checkTextEmphasis(browser);
  await checkLanguageDirection(browser);
  await checkConditionedPrefix(browser);
  await checkExclusiveWitnesses(browser);
  await checkStructuralEdgePositions(browser);
  await checkDeepStructuralTargets(browser);
  await checkChildConditions(browser);
  await checkStructuralShorthandTie(browser);
  await checkWrapAlias(browser);
  await checkStructuralFunctionComposition(browser);
  await checkEquivalentStructuralFunctions(browser);
  await checkFunctionalCompositionOrder(browser);
  await checkFunctionalAttributes(browser);
  await checkQuotedGlobal(browser);
  await checkOwnedCurrentConditions(browser);
  const base = '.a,.other {color:black}';
  const focus = '.a:hover:focus {color:blue}';
  const on = '.a[data-on]:hover {color:red}';
  // A weaker predicate for only one competitor must not change the order of the tie.
  const weaker = '.a:focus {color:green}';
  for (const reverse of [false, true]) {
    const source =
      base + weaker + (reverse ? on + focus : focus + on) + '.zone:hover .leaf {color:silver}';
    const session = createGssCompilerSession({ projectRoot: '/p' });
    const update = session.replaceStylesheet({ id: '/p/A.gss', source });
    assert.deepEqual(update.diagnostics, []);
    assert.equal(update.module.compilationMode, 'atomic');
    const { a, other } = session.getScopeSchema('/p/A.gss').exports;
    assert.ok(
      a.selfClassName.split(' ').includes(other.selfClassName),
      'The two subjects actually share the base atom'
    );
    for (const [css, active, inactive] of [
      [source, 'a', 'other'],
      [session.finalize().css, a.selfClassName, other.selfClassName]
    ]) {
      const page = await browser.newPage();
      try {
        await page.setContent(
          `<style>${css}</style><button data-on class="${active}">A</button><button data-on class="${inactive}">B</button>`
        );
        const [first, second] = await page.locator('button').all();
        const color = (el) =>
          el.evaluate((node) => node.ownerDocument.defaultView.getComputedStyle(node).color);
        await first.hover();
        assert.equal(await color(first), 'rgb(255, 0, 0)');
        await first.focus();
        assert.equal(await color(first), reverse ? 'rgb(0, 0, 255)' : 'rgb(255, 0, 0)');
        await first.evaluate((node) => node.removeAttribute('data-on'));
        assert.equal(await color(first), 'rgb(0, 0, 255)');
        await second.hover();
        await second.focus();
        assert.equal(await color(second), 'rgb(0, 0, 0)');
      } finally {
        await page.close();
      }
    }
  }
}

async function checkLocalClassWeight(browser) {
  const page = await browser.newPage();
  try {
    const red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)';
    const tests = [
      ['*.a{color:red}.a{color:blue}', blue],
      ['.a:where(div){color:red}.a{color:blue}', blue],
      ['.a{color:blue}.a:where(div){color:red}', red],
      ['.a:where(:is(div)){color:red!important}.a{color:blue!important}', blue],
      ['div.a{color:red}.a{color:blue}', red],
      [':is(.a,.b){color:red}.a{color:blue}', blue],
      [':is(>.x.y.z,.a){color:red}.a{color:blue}', blue],
      [':is(.a,.b .c){color:red}.a{color:blue}', red],
      [':is(.a,.b.c){color:red}.a{color:blue!important}', blue],
      [':is(.a,.b.c){color:red}.a{color:blue}', red],
      ['.a,.b.c{&{color:red}}.a{color:blue}', red],
      ['.a .d{color:red}.other{color:blue}', red, 'owned'],
      ['.a .d{color:red}.other{color:blue}.x:hover{opacity:.5}', red, 'owned'],
      [':is(.b.c, .a) > div > .d{color:red}.a > div > .d{color:blue}', red, 'marker'],
      [':is(.a,.b.c) > p{color:red}.a > p{color:blue}', red, 'tag']
    ];
    for (const tail of [' .d', ' > .d', ' .d:has(span)', ' .d::before']) {
      tests.push([`:is(.a,.b.c)${tail}{color:red}.a${tail}{color:blue}`, red, 'owned']);
    }
    for (const [source, expected, kind] of tests) {
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const result = session.replaceStylesheet({ id: '/p/A.gss', source });
      assert.deepEqual(result.diagnostics, []);
      const names = result.module.scopeSchema.exports;
      for (const native of [true, false]) {
        const a = native ? 'a' : names.a.selfClassName;
        const leaf = kind === 'marker' ? names.d : names.a.targets.d;
        const d = native ? 'd other' : [leaf?.selfClassName, names.other?.selfClassName].join(' ');
        const body =
          kind === 'marker'
            ? `<div><p id="target" class="${d}"></p></div>`
            : kind
              ? `<p id="target" class="${d}"><span></span></p>`
              : '';
        const css = native ? source : session.finalize().css;
        await page.setContent(`<style>${css}</style><div class="${a}">${body}</div>`);
        const actual = await page
          .locator(kind ? '#target' : 'div')
          .evaluate(
            (node, pseudo) => node.ownerDocument.defaultView.getComputedStyle(node, pseudo).color,
            source.includes('::before') ? '::before' : null
          );
        assert.equal(actual, expected, `${source} → ${css}`);
      }
    }

    const source = '.a{display:block}.a:where([data-hidden]){display:none}.b{display:block}';
    const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
    const update = session.replaceStylesheet({ id: '/p/Display.gss', source });
    assert.deepEqual(update.diagnostics, []);
    const { a, b } = update.module.scopeSchema.exports;
    for (const [css, first, last] of [
      [source, 'a', 'b'],
      [session.finalize().css, a.selfClassName, b.selfClassName]
    ]) {
      await page.setContent(`<style>${css}</style><div data-hidden></div>`);
      const displays = await page.locator('div').evaluate(
        (node, classes) =>
          classes.map((value) => {
            node.className = value;
            return node.ownerDocument.defaultView.getComputedStyle(node).display;
          }),
        [first, `${first} ${last}`, `${last} ${first}`, first]
      );
      assert.deepEqual(displays, ['none', 'block', 'block', 'none']);
    }
  } finally {
    await page.close();
  }
}

async function checkImportsLayersAndScope(browser) {
  const page = await browser.newPage();
  try {
    const red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)',
      green = 'rgb(0, 128, 0)';
    const order = '@layer 基础, 主题;';
    const theme = '@import "data:text/css,%5Bdata-x%5D%7Bcolor%3Ared%7D" layer(主题);';
    for (const [header, expected] of [
      [order + theme, red],
      [theme + order, blue]
    ]) {
      const source =
        header +
        `
        @layer 基础 { .card { color: blue } }
        .panel { @scope (&) to (& .stop) {
          --tone: green;
          :scope { color: blue }
          color: red;
          .label { color: var(--tone) }
        } }
      `;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({ id: '/p/Scope.gss', source });
      assert.deepEqual(update.diagnostics, []);
      const names = update.module.scopeSchema.exports;
      for (const native of [true, false]) {
        const cls = (key) => (native ? key : names[key].selfClassName);
        await page.setContent(`<style>${native ? source : session.finalize().css}</style>
          <div class="${cls('card')}" data-x>import</div>
          <section class="${cls('panel')}"><span class="${cls('label')}">inside</span>
            <div class="${cls('stop')}"><span class="${cls('label')}">limited</span></div>
          </section>`);
        const colors = await page
          .locator('[data-x], section, span')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).color)
          );
        assert.deepEqual(colors, [expected, blue, green, blue], `${header}, native=${native}`);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkLocalClassPriority(browser) {
  const source = `
    .a { color: red }
    [data-x] { color: blue }
    .b { color: red }
    [data-x][data-y] { color: green }
    [data-z] { color: purple !important }
  `;
  const session = createGssCompilerSession({ projectRoot: '/p' });
  const result = session.replaceStylesheet({ id: '/p/Defaults.gss', source });
  assert.deepEqual(result.diagnostics, []);
  const { a, b } = result.module.scopeSchema.exports;
  const page = await browser.newPage();
  try {
    const colors = async (css, first, last) => {
      await page.setContent(`<style>${css}</style>
        <span class="${first}" data-x>A</span><span class="${last}" data-x>B</span>
        <span data-x>Global only</span><span class="${first}" data-x data-y>Stronger</span>
        <span class="${first}" data-x data-z>Important</span>`);
      return page
        .locator('span')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).color)
        );
    };
    // Only the first tie changes. A stronger selector and !important still win.
    const red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)';
    const controls = [blue, 'rgb(0, 128, 0)', 'rgb(128, 0, 128)'];
    assert.deepEqual(await colors(source, 'a', 'b'), [blue, red, ...controls]);
    assert.deepEqual(await colors(session.finalize().css, a.selfClassName, b.selfClassName), [
      red,
      red,
      ...controls
    ]);
  } finally {
    await page.close();
  }
}

async function checkPreservedLocalOrder(browser) {
  const page = await browser.newPage();
  try {
    const red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)';
    const session = createGssCompilerSession({ projectRoot: '/p' });
    for (const reverse of [false, true]) {
      const rules = [
        ".c{color:blue}.c::before{content:'c';color:blue}.c::after{content:'p'}.a p::after{color:blue}",
        '@media (min-width:1px){:where(.a) > .c{color:red}:where(.a) > .c::before{color:red}p:is(.c)::after{color:red}}'
      ];
      const source = (reverse ? rules.reverse() : rules).join('');
      const update = session.replaceStylesheet({ id: '/p/Order.gss', source });
      assert.deepEqual(update.diagnostics, []);
      const { a, c } = update.module.scopeSchema.exports;
      for (const [css, parent, target] of [
        [source, 'a', 'c'],
        [session.finalize().css, a.selfClassName, c.selfClassName]
      ]) {
        await page.setContent(
          `<style>${css}</style><div class="${parent}"><p class="${target}"></p></div>`
        );
        const states = await page.locator('p').evaluate((el) => {
          const view = el.ownerDocument.defaultView;
          const read = () => [
            view.getComputedStyle(el).color,
            view.getComputedStyle(el, '::before').color,
            view.getComputedStyle(el, '::after').color
          ];
          const initial = read();
          el.parentElement.className = '';
          return [initial, read()];
        });
        assert.deepEqual(states, [
          reverse ? [blue, blue, blue] : [red, red, red],
          [blue, blue, red]
        ]);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkAnonymousLayers(browser) {
  const page = await browser.newPage();
  try {
    // Splitting the first anonymous layer reverses the important tie. Merging
    // both anonymous layers incorrectly lets the green important rule win.
    const source = `
      @layer base { .card { color: red } }
      @layer {
        .card { color: blue; background-color: red !important }
        .active { background-color: blue !important }
      }
      @layer { .card { background-color: green !important } }
      @layer last { .card[data-x] { color: green } }
    `;
    const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
    const result = session.replaceStylesheet({ id: '/p/Layers.gss', source });
    assert.deepEqual(result.diagnostics, []);
    const { card, active } = result.module.scopeSchema.exports;
    const target = card.selfClassName + ' ' + active.selfClassName;
    for (const [css, classes] of [
      [source, 'card active'],
      [session.finalize().css, target]
    ]) {
      await page.setContent(`<style>${css}</style>
        <span class="${classes}">middle</span><span class="${classes}" data-x>last</span>`);
      const colors = await page.locator('span').evaluateAll((nodes) =>
        nodes.map((node) => {
          const style = node.ownerDocument.defaultView.getComputedStyle(node);
          return [style.color, style.backgroundColor];
        })
      );
      assert.deepEqual(
        colors,
        [
          ['rgb(0, 0, 255)', 'rgb(0, 0, 255)'],
          ['rgb(0, 128, 0)', 'rgb(0, 0, 255)']
        ],
        css
      );
    }
  } finally {
    await page.close();
  }
}

async function checkStaticLayerOrderAndResets(browser) {
  const page = await browser.newPage();
  try {
    const red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)';
    const render = async (source, config) => {
      let css = source,
        classes = 'card';
      if (config) {
        const session = createGssCompilerSession({ projectRoot: '/p', ...config });
        const result = session.replaceStylesheet({ id: '/p/Layers.gss', source });
        assert.deepEqual(result.diagnostics, []);
        css = session.finalize().css;
        classes = result.module.scopeSchema.exports.card.selfClassName;
      }
      await page.setContent(`<style>${css}</style><div class="${classes}"></div>`);
    };
    const style = () =>
      page.locator('div').evaluate((node) => {
        const s = node.ownerDocument.defaultView.getComputedStyle(node);
        return [s.color, s.paddingTop];
      });

    // The media query gates padding. Only native CSS also changes the order of b and a.
    const layers = `@media (max-width: 600px) { @layer b { .card { padding: 2px } } }
      @layer a { .card { color: red } }
      @layer b { .card { color: blue } }`;
    for (const [config, narrow, wide] of [
      [null, red, blue],
      [{}, red, red],
      [{ layers: ['a', 'b'] }, blue, blue]
    ]) {
      await render(layers, config);
      await page.setViewportSize({ width: 500, height: 480 });
      assert.deepEqual(await style(), [narrow, '2px']);
      await page.setViewportSize({ width: 1280, height: 480 });
      assert.deepEqual(await style(), [wide, '0px']);
    }

    // Isolate the same-rule sequence so it cannot impose order on the split declarations.
    for (const [rules, expected] of [
      ['.card { color: blue } .card { all: revert-layer }', blue],
      ['.card { color: blue; all: revert-layer }', red],
      ['.card { color: blue } .card { color: revert-layer }', red]
    ]) {
      const source = `@layer base { .card { color: red } } @layer theme { ${rules} }`;
      await render(source, null);
      assert.equal((await style())[0], red, source);
      await render(source, {});
      assert.equal((await style())[0], expected, source);
    }
  } finally {
    await page.close();
  }
}

async function checkScopeMarkers(browser) {
  const page = await browser.newPage();
  try {
    const source = '.panel { display: block } @scope (.panel) to (.stop) { .card { color: blue } }';
    const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
    const result = session.replaceStylesheet({ id: '/p/Scope.gss', source });
    assert.deepEqual(result.diagnostics, []);
    const { panel, stop, card } = result.module.scopeSchema.exports;
    const markup = (root, limit, target) => `
      <section class="${root}"><span class="${target}">inside</span>
        <div class="${limit}"><span class="${target}">limited</span></div>
      </section><span class="${target}">outside</span>`;
    await page.setContent(`<style>body { color: black }${source}\n${session.finalize().css}</style>
      ${markup('panel', 'stop', 'card')}
      ${markup(panel.selfClassName, stop.selfClassName, card.selfClassName)}`);
    const colors = await page
      .locator('span')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).color)
      );
    const expected = ['rgb(0, 0, 255)', 'rgb(0, 0, 0)', 'rgb(0, 0, 0)'];
    assert.deepEqual(colors, [...expected, ...expected]);

    for (const reverse of [false, true]) {
      const section = '@scope (section) { .card { color: blue } }';
      const panelScope = '@scope (.panel) { .card { color: red } }';
      const rules = reverse ? panelScope + section : section + panelScope;
      const update = session.replaceStylesheet({ id: '/p/Scope.gss', source: rules });
      assert.deepEqual(update.diagnostics, []);
      const names = update.module.scopeSchema.exports;
      const targets = (root, target) =>
        `<section class="${root}"><span class="${target}"></span></section>
         <section><div class="${root}"><span class="${target}"></span></div></section>
         <section><span class="${target}"></span></section>`;
      await page.setContent(`<style>${rules}\n${session.finalize().css}</style>
        ${targets('panel', 'card')}${targets(names.panel.selfClassName, names.card.selfClassName)}`);
      const actual = await page
        .locator('span')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).color)
        );
      const blue = 'rgb(0, 0, 255)',
        red = 'rgb(255, 0, 0)';
      const wanted = [reverse ? blue : red, red, blue];
      assert.deepEqual(actual, [...wanted, ...wanted], rules);
    }

    // Chromium 145 drops bare declarations under a group inside @scope.
    // Compare against the explicit zero-specificity equivalent on both sides of the threshold.
    const nested = (declarations) => `@scope (.panel) { @media all { @supports (display: grid) {
      @container box (width > 200px) { :scope { color: blue } ${declarations} }
    } } }`;
    const update = session.replaceStylesheet({
      id: '/p/Scope.gss',
      source: nested('color: red; padding: 3px')
    });
    assert.deepEqual(update.diagnostics, []);
    const marker = update.module.scopeSchema.exports.panel.selfClassName;
    const reference = nested(':where(:scope) { color: red; padding: 3px }');
    await page.setContent(`<style>body { color: black }${reference}\n${session.finalize().css}</style>
      <main style="container:box / inline-size"><div class="panel"></div><div class="${marker}"></div></main>`);
    for (const [width, value] of [
      [300, ['rgb(0, 0, 255)', '3px']],
      [180, ['rgb(0, 0, 0)', '0px']]
    ]) {
      await page.locator('main').evaluate((el, w) => {
        el.style.width = w + 'px';
      }, width);
      assert.deepEqual(
        await page.locator('div').evaluateAll((nodes) =>
          nodes.map((node) => {
            const style = node.ownerDocument.defaultView.getComputedStyle(node);
            return [style.color, style.paddingTop];
          })
        ),
        [value, value]
      );
    }
  } finally {
    await page.close();
  }
}

async function checkModuleOrderIndependence(browser) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } });
  try {
    const cases = [
      {
        target: 'button',
        tag: 'button',
        source: '.button { color: red } button.button { color: blue }',
        unrelated: '.card .title { color: red } .card .title:hover { color: orange }'
      },
      {
        target: 'card',
        tag: 'div',
        source:
          '.card { display: block } @media (min-width: 640px) { .card { color: red } } @media (min-width: 1024px) { .card { color: blue } }',
        unrelated:
          '@media (min-width: 1200px) and (orientation: landscape) { .extra { opacity: .8 } }'
      }
    ];
    for (const { target, tag, source, unrelated } of cases) {
      const main = { id: '/p/Main.gss', source };
      const other = { id: '/p/Other.gss', source: unrelated };
      for (const modules of [[main], [main, other], [other, main]]) {
        const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
        for (const mod of modules) {
          assert.deepEqual(session.replaceStylesheet(mod).diagnostics, []);
        }
        const classes = session.getScopeSchema(main.id).exports[target].selfClassName;
        const native = modules.map((mod) => mod.source).join('\n');
        await page.setContent(`<style>${native}\n${session.finalize().css}</style>
          <${tag} class="${target}">native</${tag}><${tag} class="${classes}">compiled</${tag}>`);
        const colors = await page
          .locator(tag)
          .evaluateAll((nodes) =>
            nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).color)
          );
        assert.deepEqual(colors, ['rgb(0, 0, 255)', 'rgb(0, 0, 255)'], native);
      }
    }
    await page.setViewportSize({ width: 1280, height: 750 });
    for (const kind of ['media', 'container']) {
      const simple = `@${kind} (min-width: 1024px) { .card { color: blue } }`;
      const compound = `@${kind} (min-width: 1200px) and (orientation: landscape) { .card { color: green } }`;
      for (const source of [simple + compound, compound + simple]) {
        const session = createGssCompilerSession({ projectRoot: '/p' });
        const result = session.replaceStylesheet({ id: '/p/Card.gss', source });
        assert.deepEqual(result.diagnostics, []);
        const classes = result.module.scopeSchema.exports.card.selfClassName;
        const expected = source.endsWith(simple) ? 'rgb(0, 0, 255)' : 'rgb(0, 128, 0)';
        await page.setContent(`<style>${source}\n${session.finalize().css}</style>
          <section style="container-type:size;width:1240px;height:400px">
            <p class="card">native</p><p class="${classes}">compiled</p>
          </section>`);
        const colors = await page
          .locator('p')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).color)
          );
        assert.deepEqual(colors, [expected, expected], source);
      }
    }
  } finally {
    await page.close();
  }
}

export async function checkExternalEscapedOpacity(browser) {
  const page = await browser.newPage();
  try {
    const escaped = String.raw`opac\69ty`;
    for (const stages of [undefined, [{ chrome: '120' }]]) {
      const session = createGssCompilerSession({
        projectRoot: '/p',
        ...(stages && { compatibilityTargetStages: stages })
      });
      const active = (body) => `.card:global(.active){${body}}`,
        local = '.card[data-on]{opacity:.8}';
      for (const [source, expected, inactive = '1'] of [
        [active(`${escaped}:.4`), '0.4'],
        [active(`${escaped}:var(--fade);opacity:.8`), '0.8'],
        [active(`opacity:.8;${escaped}:var(--fade)`), '0.4'],
        [active(`${escaped}:var(--fade)!important;opacity:.8`), '0.4'],
        [active(`opacity:.8;${escaped}:var(--missing)`), '1'],
        [active(`opacity:.8;${escaped}:not-a-number`), '0.8'],
        [local + active(`${escaped}:.4`), '0.4', '0.8'],
        [active(`${escaped}:.4`) + local, '0.8', '0.8']
      ]) {
        const result = session.replaceStylesheet({ id: '/p/Card.gss', source });
        assert.deepEqual(result.diagnostics, [], source);
        const card = result.module.scopeSchema.exports.card.selfClassName;
        const native = source
          .replaceAll('.card', '.native')
          .replaceAll(':global(.active)', '.active');
        await page.setContent(
          `<style>section{--fade:.4}${native}${session.finalize().css}</style>` +
            `<section><b class="native" data-on></b><b class="${card}" data-on></b><i class="active"></i></section>`
        );
        for (const where of ['parent', 'card', 'none']) {
          const readings = await page.locator('section').evaluate((parent, where) => {
            parent.classList.toggle('active', where === 'parent');
            for (const card of parent.querySelectorAll('b')) {
              card.classList.toggle('active', where === 'card');
            }
            return [...parent.children].map(
              (el) => el.ownerDocument.defaultView.getComputedStyle(el).opacity
            );
          }, where);
          const opacity = where === 'card' ? expected : inactive;
          assert.deepEqual(readings, [opacity, opacity, '1'], `${source}: ${where}`);
        }
      }
      for (const [name, width] of [
        [escaped, '40px'],
        ['opacity', '40px']
      ]) {
        const result = session.replaceStylesheet({
          id: '/p/Local.gss',
          source: `.unused{${name}:.4}.note{width:40px;inline-size:80px}`
        });
        assert.equal(result.module?.compilationMode, 'atomic');
        await page.setContent(
          `<style>${session.finalize().css}</style><div class="${result.module.scopeSchema.exports.note.selfClassName}"></div>`
        );
        assert.equal(
          await page
            .locator('div')
            .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).width),
          width
        );
      }
    }
  } finally {
    await page.close();
  }
}

async function checkExternalOrder(browser) {
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const update = session.replaceStylesheet({
    id: '/p/Row.gss',
    source: '.row:global(.active){order:-1}'
  });
  assert.deepEqual(update.diagnostics, []);
  const page = await browser.newPage();
  try {
    const row = update.module.scopeSchema.exports.row.selfClassName;
    await page.setContent(
      `<style>section{display:flex}b{flex:0 0 40px}.native.active{order:-1}${session.finalize().css}</style>` +
        ['native', row].map((cls) => `<section><b>A</b><b class="${cls}">B</b></section>`).join('')
    );
    for (const target of ['parent', 'row', 'none']) {
      const layout = await page.locator('section').evaluateAll(
        (parents, target) =>
          parents.map((parent) => {
            const [a, b] = parent.children;
            parent.classList.toggle('active', target === 'parent');
            b.classList.toggle('active', target === 'row');
            return [
              parent.textContent,
              b.ownerDocument.defaultView.getComputedStyle(b).order,
              b.getBoundingClientRect().left - a.getBoundingClientRect().left
            ];
          }),
        target
      );
      const expected = target === 'row' ? ['AB', '-1', -40] : ['AB', '0', 40];
      assert.deepEqual(layout, [expected, expected], target);
    }
  } finally {
    await page.close();
  }
}

export async function checkStyleRuleLists(browser) {
  const page = await browser.newPage();
  try {
    const base = '.card{opacity:.8}',
      independent = '.other{opacity:.5}';
    const check = async (source, expected, preserved) => {
      const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
      const result = session.replaceStylesheet({
        id: '/p/Card.gss',
        source:
          source + independent + (preserved ? '.badge{border-inline-start:3px solid red}' : '')
      });
      assert.equal(result.module?.compilationMode, 'atomic');
      assert.deepEqual(
        result.diagnostics.map((d) => d.code),
        []
      );
      const scopes = result.module.scopeSchema.exports;
      for (const [css, cls] of [
        [source + independent, (name) => name],
        [session.finalize().css, (name) => scopes[name].selfClassName]
      ]) {
        await page.setContent(
          `<style>${css}</style>` +
            ['card', 'item', 'other']
              .map((name) => `<div class="${cls(name)}" data-mode="ON"></div>`)
              .join('')
        );
        assert.deepEqual(
          await page
            .locator('div')
            .evaluateAll((els) =>
              els.map((e) => e.ownerDocument.defaultView.getComputedStyle(e).opacity)
            ),
          [...expected, '0.5'],
          `${result.module.compilationMode}: ${source}`
        );
      }
    };
    for (const preserved of [false, true]) {
      const unsupported = '.item[data-mode="on" s]',
        supported = '.item[data-mode="on" i]';
      for (const list of [`.card,${unsupported}`, `${unsupported},.card`]) {
        await check(`${list}{opacity:.5}`, ['1', '1'], preserved);
        await check(`${base}${list}{opacity:.5}`, ['0.8', '1'], preserved);
      }
      await check(`${base}.card{opacity:.5}${unsupported}{opacity:.5}`, ['0.5', '1'], preserved);
      await check(
        `${base}.card,${unsupported}{opacity:var(--fade,.5)!important}`,
        ['0.8', '1'],
        preserved
      );
      await check(
        `${base}.card,${supported}{opacity:var(--missing)!important}`,
        ['1', '1'],
        preserved
      );
      await check(`${base}.card,.item,.123{opacity:.5}`, ['0.8', '1'], preserved);
      await check(String.raw`${base}.card,.item,.\31 23{opacity:.5}`, ['0.5', '0.5'], preserved);
      await check(`${base}.card,.item,{opacity:.5}`, ['0.8', '1'], preserved);
      for (const nested of [
        '.card,.item:unsupported{&{opacity:.5}}',
        '.card,.item,{&{opacity:.5}}',
        '.card,>.item{&{opacity:.5}}',
        '.card,.item > > .card{&{opacity:.5}}',
        '.card,.item:unsupported{@scope (&){opacity:.5!important}}',
        '.card,.item:unsupported{@media all{&{&{opacity:.5}}}}',
        '.card,.item{&,:unsupported{&{opacity:.5}}}',
        '.item:unsupported{:is(&,.card){opacity:.5}}'
      ]) {
        await check(base + nested, ['0.8', '1'], preserved);
      }
      await check(
        `${base}.item{opacity:1}.card,.item:unsupported{@scope{.card{opacity:.5!important}}}`,
        ['0.8', '1'],
        preserved
      );
      await check(`${base}:is(.card,.item:unsupported){&{opacity:.5}}`, ['0.5', '1'], preserved);
      await check(
        `${base}:where(.card,.item:unsupported){&{opacity:.5!important}}`,
        ['0.5', '1'],
        preserved
      );
      // A nested forgiving list drops only its invalid option; :not() does not.
      await check(
        `${base}.card,.item:is([data-mode="on" s],[data-mode="ON"]){opacity:.5}`,
        ['0.5', '0.5'],
        preserved
      );
      await check(
        `${base}.card,.item:not([data-mode="on" s]){opacity:.5}`,
        ['0.8', '1'],
        preserved
      );
      await check(`${base}.card,${supported}{opacity:.5}`, ['0.5', '0.5'], preserved);
      // The stronger item branch cannot raise the card branch above the later .card rule.
      await check(`.card,${supported}{opacity:.5}${base}`, ['0.8', '0.5'], preserved);
    }
    for (const flag of ['i', 's']) {
      const attr = `[data-mode="on" ${flag}]`,
        expected = flag === 'i' ? '0.5' : '0.8';
      for (const [branch, other, body, pseudo] of [
        [
          '.p > .leaf',
          `.item${attr}`,
          (cls) => `<b class="${cls('p')}"><i class="${cls('p.leaf')}"></i></b>`
        ],
        [
          '.p[x] .leaf',
          `.item${attr}`,
          (cls) => `<b class="${cls('p')}" x><i class="${cls('p.leaf')}"></i></b>`
        ],
        ['.card::before', `.item${attr}`, (cls) => `<i class="${cls('card')}"></i>`, '::before'],
        [
          '.card:has(> .child)',
          `.item${attr}`,
          (cls) => `<i class="${cls('card')}"><b class="${cls('child')}"></b></i>`
        ],
        [
          '.card:global(.active)',
          `.host :global(${attr})`,
          (cls) => `<i class="${cls('card')} active"></i>`
        ],
        [
          '.host :global(.active)',
          `.other :global(${attr})`,
          (cls) => `<b class="${cls('host')}"><i class="active"></i></b>`
        ]
      ]) {
        const source = `${branch}{opacity:.8}${branch},${other}{opacity:.5}`;
        const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
        const result = session.replaceStylesheet({ id: '/p/Bindings.gss', source });
        assert.deepEqual(result.diagnostics, [], source);
        const scopes = result.module.scopeSchema.exports;
        const native = source.replaceAll(/:global\(([^()]+)\)/g, '$1');
        for (const [css, cls] of [
          [native, (path) => path.split('.').at(-1)],
          [
            session.finalize().css,
            (path) =>
              path.split('.').reduce((node, name) => node.targets[name], { targets: scopes })
                .selfClassName
          ]
        ]) {
          await page.setContent(`<style>${css}</style>${body(cls)}`);
          assert.equal(
            await page
              .locator('i')
              .evaluate(
                (node, pseudo) =>
                  node.ownerDocument.defaultView.getComputedStyle(node, pseudo).opacity,
                pseudo
              ),
            expected,
            source
          );
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function checkSvgGeometry(browser) {
  const source =
    '.dot:global(.active){cx:12px;cy:10px;r:var(--radius)}' +
    '.box:global(.active){x:4px;y:6px;rx:5px;ry:3px}.line:global(.active){d:path("M0 0 H18")}';
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const result = session.replaceStylesheet({ id: '/p/Svg.gss', source });
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.module.compilationMode, 'atomic');
  const { dot, box, line } = result.module.scopeSchema.exports;
  const page = await browser.newPage();
  try {
    for (const [css, circle, rect, path] of [
      [source.replaceAll(':global(.active)', '.active'), 'dot', 'box', 'line'],
      [session.finalize().css, dot.selfClassName, box.selfClassName, line.selfClassName]
    ]) {
      await page.setContent(`<style>${css}</style><svg style="--radius:5px"><circle cx="2" cy="2" r="1" class="${circle}"/>
        <rect x="0" y="0" width="20" height="12" class="${rect}"/><path d="M0 0 H4" class="${path}"/></svg>`);
      for (const active of [true, false]) {
        const actual = await page.locator('svg').evaluate((svg, active) => {
          const [circle, rect, path] = svg.children;
          for (const shape of svg.children) {
            shape.classList.toggle('active', active);
          }
          const { x, y, width, height } = circle.getBBox(),
            bounds = rect.getBBox();
          const point = svg.createSVGPoint();
          point.x = bounds.x + 0.2;
          point.y = bounds.y + 0.2;
          const style = svg.ownerDocument.defaultView.getComputedStyle(rect);
          return [
            x,
            y,
            width,
            height,
            bounds.x,
            bounds.y,
            style.rx,
            style.ry,
            rect.isPointInFill(point),
            path.getTotalLength()
          ];
        }, active);
        assert.deepEqual(
          actual,
          active
            ? [7, 5, 10, 10, 4, 6, '5px', '3px', false, 18]
            : [1, 1, 2, 2, 0, 0, 'auto', 'auto', true, 4]
        );
      }
    }
  } finally {
    await page.close();
  }
}

async function checkDeepClassReferences(browser) {
  const source = `.group > .btn { display:block; margin-left:0 }
    .group > :not(.check:first-child) + .btn { margin-left:calc(var(--stroke) * -1) }
    .doc .block { display:block }
    .doc .block pre:has(+ .copy) { min-height:52px }
    .form .field { margin-left:-1px }
    .form :where(.field) ~ label { padding-left:4px }
    .field ~ .label { padding-right:5px }
    .field[disabled] ~ .label, .field:disabled ~ .label { opacity:.5 }`;
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const update = session.replaceStylesheet({ id: '/p/Components.gss', source });
  assert.deepEqual(update.diagnostics, []);
  const { group, check, doc, copy, form, field } = update.module.scopeSchema.exports;
  const page = await browser.newPage();
  try {
    for (const compiled of [false, true]) {
      await page.setContent(`<!doctype html><style>${compiled ? session.finalize().css : source}</style>
        <div style="--stroke:2px" class="${compiled ? group.selfClassName : 'group'}">
          <i></i><button class="${compiled ? group.targets.btn.selfClassName : 'btn'}"></button>
        </div>
        <article class="${compiled ? doc.selfClassName : 'doc'}">
          <div class="${compiled ? doc.targets.block.selfClassName : 'block'}">
            <pre>code</pre><span class="${compiled ? copy.selfClassName : 'copy'}"></span>
          </div>
        </article>
        <fieldset class="${compiled ? form.selfClassName : 'form'}">
          <input disabled class="${compiled ? form.targets.field.selfClassName : 'field'}">
          <label class="${compiled ? field.targets.label.selfClassName : 'label'}"></label>
        </fieldset>`);
      const states = await page.locator('input').evaluate(
        (input, exclude) => {
          const document = input.ownerDocument;
          const style = (tag) => document.defaultView.getComputedStyle(document.querySelector(tag));
          const read = () => [
            style('button').marginLeft,
            style('pre').minHeight,
            style('input').marginLeft,
            style('label').paddingLeft,
            style('label').paddingRight,
            style('label').opacity
          ];
          const initial = read();
          const label = document.querySelector('label');
          input.disabled = false;
          input.parentElement.disabled = true;
          label.before(document.createElement('b'));
          document.querySelector('button').parentElement.style.setProperty('--stroke', '3px');
          const separated = read();
          document.querySelector('i').className = exclude;
          document.querySelector('span').remove();
          input.parentElement.disabled = false;
          const enabled = read();
          input.disabled = true;
          input.before(label);
          return [initial, separated, enabled, read()];
        },
        compiled ? check.selfClassName : 'check'
      );
      assert.deepEqual(states, [
        ['-2px', '52px', '-1px', '4px', '5px', '0.5'],
        ['-3px', '52px', '-1px', '4px', '5px', '0.5'],
        ['0px', '0px', '-1px', '4px', '5px', '1'],
        ['0px', '0px', '-1px', '0px', '0px', '1']
      ]);
    }
  } finally {
    await page.close();
  }
}

async function checkSourceComposition(browser) {
  const source = `.form .field { color:blue }
  .field { color:red; padding-left:7px }
  .field[data-on] .caption { opacity:.6 }
  .field[data-on] .caption::before { content:"on" }
  .field > .item + .label { margin-left:11px }
  .field + .note { margin-right:8px }
  .field:has(> .item) { padding-right:9px }
  .field:has(> .item):has(> .label) { padding-bottom:10px }
  .field strong { padding-top:12px }
  .field:global(.selected) { padding-top:4px }
  .form .field .item { display:block }
  .other .item { display:block }`;
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const update = session.replaceStylesheet({ id: '/p/Chain.gss', source });
  assert.deepEqual(update.diagnostics, []);
  const { form, field, other } = update.module.scopeSchema.exports;
  const deep = form.targets.field;
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html><style>${session.finalize().css}</style>
      <section class="${deep.selfClassName} selected" data-on>
        <i class="${deep.targets.item.selfClassName}"></i>
        <label class="${field.targets.item.targets.label.selfClassName}"></label>
        <strong class="${field.targets.caption.selfClassName}"></strong>
      </section><aside class="${field.targets.note.selfClassName}"></aside>`);
    const states = await page.locator('section').evaluate((section, unrelated) => {
      const { ownerDocument: doc } = section;
      const style = (tag, pseudo) =>
        doc.defaultView.getComputedStyle(doc.querySelector(tag), pseudo);
      const read = () => [
        style('section').color,
        style('section').padding,
        style('strong').opacity,
        style('strong', '::before').content,
        style('strong').paddingTop,
        style('label').marginLeft,
        style('aside').marginRight
      ];
      const initial = read();
      const item = section.querySelector('i');
      item.className = unrelated;
      const differentPath = read();
      item.remove();
      section.removeAttribute('data-on');
      section.classList.remove('selected');
      section.after(doc.createElement('div'));
      return [initial, differentPath, read()];
    }, other.targets.item.selfClassName);
    assert.deepEqual(states, [
      ['rgb(0, 0, 255)', '4px 9px 10px 7px', '0.6', '"on"', '12px', '11px', '8px'],
      ['rgb(0, 0, 255)', '4px 9px 10px 7px', '0.6', '"on"', '12px', '11px', '8px'],
      ['rgb(0, 0, 255)', '0px 0px 0px 7px', '1', 'none', '12px', '0px', '0px']
    ]);
  } finally {
    await page.close();
  }
}

async function checkRepeatedSources(browser) {
  const source = `.p[x] > .p[y] > .b { padding-left:1px }
    .p[x] > .p[y] > .b:has(i) { padding-right:2px }
    .p[x] > .p[y] > .b strong { padding-top:3px }
    .p[x] > .p[y] strong { padding-bottom:4px }
    .p + .p { margin-right:6px }
    .p + .note { margin-left:5px }`;
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const update = session.replaceStylesheet({ id: '/p/Repeated.gss', source });
  assert.deepEqual(update.diagnostics, []);
  const { p } = update.module.scopeSchema.exports;
  const inner = p.targets.p;
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html><style>${session.finalize().css}</style>
      <section x class="${p.selfClassName}"><div y class="${inner.selfClassName}">
        <article class="${inner.targets.b.selfClassName}"><i></i><strong></strong></article>
      </div></section><aside class="${p.targets.note.selfClassName}"></aside>
      <i class="${p.selfClassName}"></i><i class="${inner.selfClassName}"></i><i class="${inner.selfClassName}"></i>`);
    assert.deepEqual(
      await page
        .locator('body > i')
        .evaluateAll((nodes) =>
          nodes.map((el) => el.ownerDocument.defaultView.getComputedStyle(el).marginRight)
        ),
      ['0px', '6px', '6px']
    );
    const states = await page.locator('section').evaluate((outer, repeated) => {
      const doc = outer.ownerDocument;
      const style = (tag) => doc.defaultView.getComputedStyle(doc.querySelector(tag));
      const read = () => [
        style('article').paddingLeft,
        style('article').paddingRight,
        style('strong').paddingTop,
        style('strong').paddingBottom,
        style('aside').marginLeft
      ];
      const initial = read();
      outer.className = repeated;
      const sameClass = read();
      outer.removeAttribute('x');
      const withoutAttribute = read();
      outer.setAttribute('x', '');
      const wrapper = doc.createElement('div');
      wrapper.append(outer.firstElementChild);
      outer.append(wrapper);
      return [initial, sameClass, withoutAttribute, read()];
    }, inner.selfClassName);
    assert.deepEqual(states, [
      ['1px', '2px', '3px', '4px', '5px'],
      ['1px', '2px', '3px', '4px', '5px'],
      ['0px', '0px', '0px', '0px', '5px'],
      ['0px', '0px', '0px', '0px', '5px']
    ]);
    const chain =
      '.a[x] .c{color:red}.a[x] .b .c{color:blue}.a[x] .b > .c::before{content:"child"}';
    const tree = session.replaceStylesheet({ id: '/p/Chain.gss', source: chain });
    assert.deepEqual(tree.diagnostics, []);
    const { a } = tree.module.scopeSchema.exports;
    const b = a.targets.b;
    for (const [css, outer, middle, target] of [
      [chain, 'a', 'b', 'c'],
      [session.finalize().css, a.selfClassName, b.selfClassName, b.targets.c.selfClassName]
    ]) {
      await page.setContent(
        `<style>${css}</style><section class="${outer}" x><div class="${middle}"><span class="${target}"></span></div></section>`
      );
      const readings = await page.locator('span').evaluate((node) => {
        const middle = node.parentElement;
        const outer = middle.parentElement;
        const style = (el, pseudo) => node.ownerDocument.defaultView.getComputedStyle(el, pseudo);
        const read = () => [style(node).color, style(node, '::before').content];
        const direct = read();
        const wrapper = node.ownerDocument.createElement('div');
        middle.append(wrapper);
        wrapper.append(node);
        const indirect = read();
        outer.append(node);
        return [direct, indirect, read()];
      });
      assert.deepEqual(readings, [
        ['rgb(0, 0, 255)', '"child"'],
        ['rgb(0, 0, 255)', 'none'],
        ['rgb(255, 0, 0)', 'none']
      ]);
    }
  } finally {
    await page.close();
  }
}

async function checkDynamicFunctions(browser) {
  const source = `.tile {
    width: clamp(10px, round(up, var(--gap), 5px), 30px);
    height: calc(var(--gap) + env(safe-area-inset-bottom, 0px));
    color: light-dark(#126abc, oklch(80% .12 60));
    background-color: color-mix(in oklab, currentcolor 50%, transparent);
  }`;
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const update = session.replaceStylesheet({ id: '/p/Tile.gss', source });
  assert.deepEqual(update.diagnostics, []);
  const page = await browser.newPage();
  try {
    const tile = update.module.scopeSchema.exports.tile.selfClassName;
    await page.setContent(`<!doctype html><style>${source}\n${session.finalize().css}</style>
      <div class="tile"></div><div class="${tile}"></div>`);
    const [light, dark] = await page.locator('div').evaluateAll((nodes) => {
      const root = nodes[0].ownerDocument.documentElement;
      return ['light', 'dark'].map((scheme) => {
        root.style.colorScheme = scheme;
        root.style.setProperty('--gap', scheme === 'light' ? '12px' : '34px');
        return nodes.map((el) => {
          const s = el.ownerDocument.defaultView.getComputedStyle(el);
          return [s.width, s.height, s.color, s.backgroundColor];
        });
      });
    });
    assert.deepEqual(light[0], light[1]);
    assert.deepEqual(dark[0], dark[1]);
    assert.deepEqual([light[0][0], dark[0][0]], ['15px', '30px']);
    for (const [index, value] of light[0].entries()) {
      assert.notEqual(value, dark[0][index]);
    }
  } finally {
    await page.close();
  }
}

async function checkCompoundMarkers(browser) {
  const page = await browser.newPage();
  const check = async (css, subject, flag, path = '', padding = '0px') => {
    await page.setContent(
      `<style>${css}</style>` +
        [subject, flag, `${subject} ${flag}`, path].map((c) => `<i class="${c}"></i>`).join('') +
        `<span class="${subject}"><i class="${flag}"></i></span>`
    );
    assert.deepEqual(
      await page.locator('i').evaluateAll((nodes) =>
        nodes.map((el) => {
          const s = el.ownerDocument.defaultView.getComputedStyle(el);
          return [s.opacity, s.paddingTop];
        })
      ),
      [
        ['1', '0px'],
        ['1', '0px'],
        ['0.5', '0px'],
        ['1', padding],
        ['1', '0px']
      ]
    );
  };
  try {
    for (const selector of ['.button.active', '.button:is(.active)']) {
      const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
      const source = `${selector}{opacity:.5}`;
      const compile = (source) => {
        const update = session.replaceStylesheet({ id: '/p/A.gss', source });
        assert.deepEqual(update.diagnostics, []);
        return update.module.scopeSchema.exports;
      };
      const simple = compile(source);
      assert.deepEqual(simple.button.targets, {});
      assert.deepEqual(Object.keys(simple).sort(), ['active', 'button']);
      assert.equal(
        session.finalize().manifest.rules[0].selector,
        `.${simple.button.selfClassName}:is(.${simple.active.selfClassName})`
      );
      const { button, active } = compile(source + '.button .active{padding:8px}');
      const b = button.selfClassName,
        a = active.selfClassName,
        deep = button.targets.active.selfClassName;
      const native = `${selector}{opacity:.5}.deep{padding:8px}`; // JSX explicitly selects the ownership path.
      await check(native, 'button', 'active', 'deep', '8px');
      await check(session.finalize().css, b, a, deep, '8px');

      const fallback = session.replaceStylesheet({
        id: '/p/A.gss',
        source: source + '.badge{border-inline-start:3px solid red}'
      });
      assert.equal(fallback.module?.compilationMode, 'atomic');
      assert.deepEqual(
        fallback.diagnostics.map((d) => d.code),
        []
      );
      const scopes = fallback.module.scopeSchema.exports;
      assert.deepEqual(Object.keys(scopes).sort(), ['active', 'badge', 'button']);
      assert.deepEqual(scopes.button.targets, {});
      await check(source, 'button', 'active');
      await check(session.finalize().css, scopes.button.selfClassName, scopes.active.selfClassName);
    }
  } finally {
    await page.close();
  }
}

async function checkHasListAgainstSibling(browser) {
  const page = await browser.newPage();
  try {
    const observed = '.root .card:has(.a,.b:checked){opacity:.5}',
      sibling = '.root[ready] + .card{opacity:.75}';
    for (const source of [observed + sibling, sibling + observed]) {
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const result = session.replaceStylesheet({ id: '/p/A.gss', source });
      assert.deepEqual(result.diagnostics, []);
      const { root, a } = result.module.scopeSchema.exports;
      for (const [css, anchor, card, child] of [
        [source, 'root', 'card', 'a'],
        [
          session.finalize().css,
          root.selfClassName,
          root.targets.card.selfClassName,
          a.selfClassName
        ]
      ]) {
        // Only the weaker list branch (.a) ever matches. The unchecked branch still sets specificity.
        await page.setContent(
          `<style>${css}</style>` +
            [
              [true, true],
              [false, true],
              [true, false],
              [false, false]
            ]
              .map(
                ([ready, hasChild]) =>
                  `<section class="${anchor}"><i class="${anchor}" ${ready ? 'ready' : ''}></i>` +
                  `<article class="${card}">${hasChild ? `<b class="${child}"></b>` : ''}</article></section>`
              )
              .join('')
        );
        assert.deepEqual(
          await page
            .locator('article')
            .evaluateAll((nodes) =>
              nodes.map((el) => el.ownerDocument.defaultView.getComputedStyle(el).opacity)
            ),
          ['0.5', '0.5', '0.75', '1']
        );
      }
    }
  } finally {
    await page.close();
  }
}

async function checkHasListValidity(browser) {
  const page = await browser.newPage();
  try {
    const supportsCaseSensitive = await page.evaluate(() =>
      globalThis.CSS.supports('selector([data-kind="yes" s])')
    );
    for (const flag of ['i', 's']) {
      const source = `.box:has(> [data-kind="yes" ${flag}], > [ready]){opacity:.5}`;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const result = session.replaceStylesheet({ id: '/p/A.gss', source });
      assert.deepEqual(result.diagnostics, []);
      const valid = flag === 'i' || supportsCaseSensitive;
      for (const [css, box] of [
        [source, 'box'],
        [session.finalize().css, result.module.scopeSchema.exports.box.selfClassName]
      ]) {
        await page.setContent(
          `<style>${css}</style>` +
            ['data-kind="yes"', 'ready', 'ready data-kind="yes"', '']
              .map((attrs) => `<div class="${box}"><i ${attrs}></i></div>`)
              .join('')
        );
        const values = await page
          .locator('div')
          .evaluateAll((nodes) =>
            nodes.map((el) => el.ownerDocument.defaultView.getComputedStyle(el).opacity)
          );
        assert.deepEqual(values, valid ? ['0.5', '0.5', '0.5', '1'] : ['1', '1', '1', '1']);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkNativeAttributeSubjects(browser) {
  const source =
    '.box:has(> [data-kind^="warn" i]){opacity:.5}.box :global([data-kind~="ready" i]){outline-style:solid}';
  const session = createGssCompilerSession({ projectRoot: '/p' });
  const result = session.replaceStylesheet({ id: '/p/A.gss', source });
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(Object.keys(result.module.scopeSchema.exports), ['box']);
  const page = await browser.newPage();
  try {
    for (const [css, box] of [
      [source.replace(':global([data-kind~="ready" i])', '[data-kind~="ready" i]'), 'box'],
      [session.finalize().css, result.module.scopeSchema.exports.box.selfClassName]
    ]) {
      await page.setContent(
        `<style>${css}</style><div class="${box}"><i></i></div><i data-kind="ready"></i>`
      );
      for (const [kind, opacity, outline] of [
        ['WARN READY', '0.5', 'solid'],
        ['warn', '0.5', 'none'],
        ['Ready', '1', 'solid'],
        ['already', '1', 'none']
      ]) {
        await page
          .locator('div > i')
          .evaluate((el, value) => el.setAttribute('data-kind', value), kind);
        assert.deepEqual(
          await page.locator('div, i').evaluateAll((nodes) =>
            nodes.map((el) => {
              const style = el.ownerDocument.defaultView.getComputedStyle(el);
              return [style.opacity, style.outlineStyle];
            })
          ),
          [
            [opacity, 'none'],
            ['1', outline],
            ['1', 'none']
          ]
        );
      }
    }
  } finally {
    await page.close();
  }
}

async function checkNestedAttributeSubjects(browser) {
  const source = String.raw`.box {
    &[lang|=en] { --space: 2px 4px }
    [lang|=en] { [data-outside] & { opacity: .5 } }
    & > .a\|b[data-key="a|b"] { margin: var(--space, 7px); margin-left: 9px }
  }`;
  const session = createGssCompilerSession({ projectRoot: '/p' });
  const result = session.replaceStylesheet({ id: '/p/A.gss', source });
  assert.deepEqual(result.diagnostics, []);
  const { box } = result.module.scopeSchema.exports;
  const page = await browser.newPage();
  try {
    for (const [css, parent, child] of [
      [source, 'box', 'a|b'],
      [session.finalize().css, box.selfClassName, box.targets['a|b'].selfClassName]
    ]) {
      await page.setContent(
        `<style>${css}</style><main data-outside><div class="${parent}"><i class="${child}" lang="en"></i></div></main>`
      );
      const opacity = () =>
        page
          .locator('i')
          .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).opacity);
      assert.equal(await opacity(), '0.5');
      await page.locator('main').evaluate((el) => el.removeAttribute('data-outside'));
      assert.equal(await opacity(), '1');
      for (const [lang, key, expected] of [
        ['en-US', 'a|b', ['2px', '4px', '9px']],
        ['english', 'a|b', ['7px', '7px', '9px']],
        ['en', 'ab', ['0px', '0px', '0px']],
        ['en', 'a|b', ['2px', '4px', '9px']]
      ]) {
        const actual = await page.locator('i').evaluate(
          (el, [language, value]) => {
            el.parentElement.lang = language;
            el.dataset.key = value;
            const style = el.ownerDocument.defaultView.getComputedStyle(el);
            return [style.marginTop, style.marginRight, style.marginLeft];
          },
          [lang, key]
        );
        assert.deepEqual(actual, expected, `${lang} ${key} in ${css}`);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkTextEmphasis(browser) {
  const page = await browser.newPage();
  try {
    const shorthand = 'text-emphasis:var(--mark)',
      longhand = 'text-emphasis-color:blue';
    for (const [declarations, expectedColor] of [
      [`${shorthand};${longhand}`, 'rgb(0, 0, 255)'],
      [`${longhand};${shorthand}`, 'rgb(255, 0, 0)'],
      [`${longhand}!important;${shorthand}`, 'rgb(0, 0, 255)']
    ]) {
      const source = `.text{text-emphasis-position:under left;${declarations}}`;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const result = session.replaceStylesheet({ id: '/p/E.gss', source });
      assert.deepEqual(result.diagnostics, []);
      assert.equal(result.module.compilationMode, 'atomic');
      for (const [css, scope] of [
        [source, 'text'],
        [session.finalize().css, result.module.scopeSchema.exports.text.selfClassName]
      ]) {
        await page.setContent(
          `<style>${css}</style><p class="${scope}" style="--mark:dot red">text</p>`
        );
        assert.deepEqual(
          await page.locator('p').evaluate((el) => {
            const s = el.ownerDocument.defaultView.getComputedStyle(el);
            return [s.textEmphasisColor, s.textEmphasisStyle, s.textEmphasisPosition];
          }),
          [expectedColor, 'dot', 'under left']
        );
      }
    }
  } finally {
    await page.close();
  }
}

async function checkLanguageDirection(browser) {
  const page = await browser.newPage();
  try {
    const lang = '.panel:LANG(zh) > .text{color:red}',
      dir = '.panel > .text:DIR(rtl){color:blue}';
    for (const langLast of [false, true]) {
      const source = langLast ? dir + lang : lang + dir;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const result = session.replaceStylesheet({ id: '/p/D.gss', source });
      assert.deepEqual(result.diagnostics, []);
      const { panel } = result.module.scopeSchema.exports;
      for (const [css, parent, child] of [
        [source, 'panel', 'text'],
        [session.finalize().css, panel.selfClassName, panel.targets.text.selfClassName]
      ]) {
        await page.setContent(
          `<style>span{color:green}${css}</style><article><div class="${parent}"><span class="${child}">text</span></div></article>`
        );
        const actual = await page.locator('span').evaluate((el) => {
          const read = () => el.ownerDocument.defaultView.getComputedStyle(el).color;
          const outer = el.closest('article');
          outer.lang = 'en';
          outer.dir = 'ltr';
          const values = [read()];
          outer.lang = 'zh-Hant';
          values.push(read());
          outer.dir = 'rtl';
          values.push(read());
          outer.lang = 'en';
          values.push(read());
          el.lang = 'zh';
          el.dir = 'ltr';
          values.push(read());
          return values;
        });
        assert.deepEqual(actual, [
          'rgb(0, 128, 0)',
          'rgb(255, 0, 0)',
          langLast ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 255)',
          'rgb(0, 0, 255)',
          'rgb(0, 128, 0)'
        ]);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkConditionedPrefix(browser) {
  const page = await browser.newPage();
  try {
    for (const edge of ['>', ' ']) {
      const source = `.a:is([x]) .gap .mid[y] ${edge} .b:is(.active){color:blue}`;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({ id: '/p/Chain.gss', source });
      assert.deepEqual(update.diagnostics, []);
      const { a, active } = update.module.scopeSchema.exports,
        mid = a.targets.gap.targets.mid;
      for (const [css, parent, gapClass, middle, target, flag] of [
        [source, 'a', 'gap', 'mid', 'b', 'active'],
        [
          session.finalize().css,
          a.selfClassName,
          a.targets.gap.selfClassName,
          mid.selfClassName,
          mid.targets.b.selfClassName,
          active.selfClassName
        ]
      ]) {
        for (const [x, y, enabled, wrap, hit, gap = true] of [
          [true, true, true, false, true],
          [false, true, true, false, false],
          [true, false, true, false, false],
          [true, true, false, false, false],
          [true, true, true, true, edge === ' '],
          [true, true, true, false, false, false]
        ]) {
          const leaf = `<i class="${target} ${enabled ? flag : ''}"></i>`;
          await page.setContent(
            `<style>i{color:red}${css}</style><div class="${parent}" ${x ? 'x' : ''}><div class="${gap ? gapClass : ''}"><div class="${middle}" ${y ? 'y' : ''}>${wrap ? `<div>${leaf}</div>` : leaf}</div></div></div>`
          );
          assert.equal(
            await page
              .locator('i')
              .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).color),
            hit ? 'rgb(0, 0, 255)' : 'rgb(255, 0, 0)'
          );
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function checkExclusiveWitnesses(browser) {
  const page = await browser.newPage();
  const red = 'rgb(255, 0, 0)',
    blue = 'rgb(0, 0, 255)';
  try {
    for (const [left, right, html] of [
      [
        '.a[type=button] + .b',
        '.a[type=BUTTON] + .b',
        '<button type=button class=a></button><i class=b></i>'
      ],
      [
        '.a[data-mode=on] .b',
        '.a[data-mode=off] .b',
        '<div class=a data-mode=on><div class=a data-mode=off><i class=b></i></div></div>'
      ]
    ]) {
      for (const reverse of [false, true]) {
        const rules = [`${left}{color:red}`, `${right}{color:blue}`];
        const source = (reverse ? rules.reverse() : rules).join('');
        await page.setContent(`<style>${source}</style>${html}`);
        assert.deepEqual(
          await page
            .locator('i')
            .evaluate(
              (el, selectors) => [
                ...selectors.map((s) => el.matches(s)),
                el.ownerDocument.defaultView.getComputedStyle(el).color
              ],
              [left, right]
            ),
          [true, true, reverse ? red : blue]
        );
        const session = createGssCompilerSession({ projectRoot: '/p' });
        const update = session.replaceStylesheet({ id: '/p/S.gss', source });
        assert.deepEqual(update.diagnostics, []);
        const a = update.module.scopeSchema.exports.a;
        assert.match(a.selfClassName, /^\S+$/);
        assert.equal(session.finalize().manifest.rules.length, 2);
        const marked = html
          .replaceAll('class=a', `class="${a.selfClassName}"`)
          .replace('class=b', `class="${a.targets.b.selfClassName}"`);
        await page.setContent(`<style>${session.finalize().css}</style>${marked}`);
        assert.equal(
          await page
            .locator('i')
            .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).color),
          reverse ? red : blue
        );
      }
    }
    // A weaker rule refining only one side of the tie must not lift its equal-strength competitor.
    for (const reverse of [false, true]) {
      const on = '.a[data-mode=on][x] .b{color:red}',
        off = '.a[data-mode=off][y] .b{color:blue}';
      const source = '.a[x] .b{color:orange}' + (reverse ? off + on : on + off);
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({ id: '/p/Nested.gss', source });
      assert.deepEqual(update.diagnostics, []);
      const a = update.module.scopeSchema.exports.a;
      for (const [css, parent, target] of [
        [source, 'a', 'b'],
        [session.finalize().css, a.selfClassName, a.targets.b.selfClassName]
      ]) {
        for (const [outer, inner, expected] of [
          [true, true, reverse ? red : blue],
          [true, false, red],
          [false, true, blue],
          [false, false, 'rgb(0, 128, 0)']
        ]) {
          await page.setContent(
            `<style>i{color:green}${css}</style><div class="${parent}" ${outer ? 'data-mode=on x' : ''}><div class="${parent}" ${inner ? 'data-mode=off y' : ''}><i class="${target}"></i></div></div>`
          );
          assert.equal(
            await page
              .locator('i')
              .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).color),
            expected
          );
        }
      }
    }
    const source = '.a[x] > .b[data-mode=A]{color:red}.a[y] > .b[data-mode=a]{color:blue}';
    const session = createGssCompilerSession({ projectRoot: '/p' });
    const update = session.replaceStylesheet({ id: '/p/S.gss', source });
    assert.deepEqual(update.diagnostics, []);
    const { a } = update.module.scopeSchema.exports;
    for (const [css, parent, child] of [
      [source, 'a', 'b'],
      [session.finalize().css, a.selfClassName, a.targets.b.selfClassName]
    ]) {
      await page.setContent(
        `<style>${css}</style><div x y class="${parent}"><i class="${child}"></i></div>`
      );
      for (const [mode, expected] of [
        ['A', red],
        ['a', blue]
      ]) {
        assert.equal(
          await page.locator('i').evaluate((el, value) => {
            el.dataset.mode = value;
            return el.ownerDocument.defaultView.getComputedStyle(el).color;
          }, mode),
          expected
        );
      }
    }
  } finally {
    await page.close();
  }
}

async function checkStructuralEdgePositions(browser) {
  const page = await browser.newPage();
  try {
    for (const reverse of [false, true]) {
      const rules = ['.p > .m .b{color:red!important}', '.p .m > .b{color:blue}'];
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({
        id: '/p/Edges.gss',
        source: (reverse ? rules.reverse() : rules).join('')
      });
      assert.deepEqual(update.diagnostics, []);
      const { p } = update.module.scopeSchema.exports,
        m = p.targets.m,
        b = m.targets.b;
      // The second rule binds m > b; p is an ownership prefix, not a required ancestor.
      const refs = ['.p > .m .b{color:red!important}', '.m.m > .b{color:blue}'];
      for (const [css, parent, middle, target] of [
        [(reverse ? refs.reverse() : refs).join(''), 'p', 'm', 'b'],
        [session.finalize().css, p.selfClassName, m.selfClassName, b.selfClassName]
      ]) {
        const leaf = `<button class="${target}"></button>`,
          wrap = (html) => `<div>${html}</div>`;
        const container = (name, html) => `<section class="${name}">${html}</section>`;
        for (const [html, expected] of [
          [container(middle, leaf), 'rgb(0, 0, 255)'],
          [container(parent, container(middle, wrap(leaf))), 'rgb(255, 0, 0)'],
          [container(parent, container(middle, leaf)), 'rgb(255, 0, 0)'],
          [container(middle, wrap(leaf)), 'rgb(0, 128, 0)']
        ]) {
          await page.setContent(`<style>button{color:green}${css}</style>${html}`);
          assert.equal(
            await page
              .locator('button')
              .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).color),
            expected
          );
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function checkDeepStructuralTargets(browser) {
  const page = await browser.newPage();
  try {
    for (const edge of ['>', '+', '~']) {
      const source = `
        .wrap .a .b ${edge} .c{padding:1px}
        .a .b[x] ${edge} .c::before{content:"hit"}
        .a .b[x] ${edge} .c:has(> em){opacity:.5}`;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({ id: '/p/Deep.gss', source });
      assert.deepEqual(update.diagnostics, []);
      const { wrap } = update.module.scopeSchema.exports;
      const a = wrap.targets.a,
        b = a.targets.b;
      for (const [css, outer, group, anchor, target] of [
        [source, 'wrap', 'a', 'b', 'c'],
        [
          session.finalize().css,
          wrap.selfClassName,
          a.selfClassName,
          b.selfClassName,
          b.targets.c.selfClassName
        ]
      ]) {
        const leaf = `<span class="${target}"><em></em></span>`;
        const children =
          edge === '>'
            ? `<div class="${anchor}" x>${leaf}</div>`
            : `<div class="${anchor}" x></div>${leaf}`;
        await page.setContent(
          `<style>${css}</style><main class="${outer}"><section class="${group}">${children}</section></main>`
        );
        const states = await page.locator('span').evaluate((el, child) => {
          const doc = el.ownerDocument;
          const read = () => [
            doc.defaultView.getComputedStyle(el, '::before').content,
            doc.defaultView.getComputedStyle(el).opacity
          ];
          const initial = read();
          const gap = doc.createElement('i');
          el.before(gap);
          if (child) {
            gap.append(el);
          }
          const separated = read();
          doc.querySelector('[x]').removeAttribute('x');
          return [initial, separated, read()];
        }, edge === '>');
        const hit = ['"hit"', '0.5'],
          miss = ['none', '1'];
        assert.deepEqual(states, [hit, edge === '~' ? hit : miss, miss]);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkChildConditions(browser) {
  const page = await browser.newPage();
  try {
    for (const blueLast of [false, true]) {
      const rules = (base, deep) => {
        const whenFocused = `.panel[data-open] > .${deep}:focus`;
        const colors = blueLast ? ['green', 'blue'] : ['blue', 'green'];
        return (
          `.${base}{color:red}` +
          colors.map((color) => `${whenFocused}{color:${color}}`).join('') +
          `.panel[data-open] > .${deep}[data-mode^="warn" i]{color:${colors[1]}}`
        );
      };
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({
        id: '/p/C.gss',
        source: rules('button', 'button')
      });
      assert.deepEqual(update.diagnostics, []);
      const { panel, button } = update.module.scopeSchema.exports;
      for (const [css, parent, deep, shallow] of [
        [rules('button', 'button'), 'panel', 'button', 'button'],
        [
          session.finalize().css,
          panel.selfClassName,
          panel.targets.button.selfClassName,
          button.selfClassName
        ]
      ]) {
        await page.setContent(
          `<style>${css}</style><section data-open class="${parent}"><button class="${deep}">child</button></section>`
        );
        const readings = await page.locator('button').evaluate((node, shallowClass) => {
          const parent = node.parentElement;
          const color = () => node.ownerDocument.defaultView.getComputedStyle(node).color;
          const colors = [color()];
          node.focus();
          colors.push(color());
          parent.removeAttribute('data-open');
          node.setAttribute('data-open', '');
          colors.push(color());
          parent.setAttribute('data-open', '');
          node.blur();
          colors.push(color());
          node.dataset.mode = 'WARNING';
          colors.push(color());
          delete node.dataset.mode;
          const wrapper = node.ownerDocument.createElement('div');
          wrapper.setAttribute('data-open', '');
          parent.append(wrapper);
          wrapper.append(node);
          node.focus();
          colors.push(color());
          parent.append(node);
          node.focus();
          colors.push(color());
          node.className = shallowClass;
          colors.push(color());
          return colors;
        }, shallow);
        const red = 'rgb(255, 0, 0)',
          winner = blueLast ? 'rgb(0, 0, 255)' : 'rgb(0, 128, 0)';
        assert.deepEqual(readings, [red, winner, red, red, winner, red, winner, winner]);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkStructuralShorthandTie(browser) {
  const page = await browser.newPage();
  try {
    for (const withFunction of [false, true]) {
      for (const redLast of [false, true]) {
        const red = `.p${withFunction ? ':is([x],[y][z])' : '[x]'} > .b{background-color:red}`;
        const blue = `.q[v][w]${withFunction ? '[u]' : ''}{background:var(--paint)}`;
        const source = '.b{background-color:green}' + (redLast ? blue + red : red + blue);
        const session = createGssCompilerSession({ projectRoot: '/p' });
        const update = session.replaceStylesheet({ id: '/p/B.gss', source });
        assert.deepEqual(update.diagnostics, []);
        const { p, q } = update.module.scopeSchema.exports;
        for (const [css, parent, target] of [
          [source, 'p', 'b q'],
          [
            session.finalize().css,
            p.selfClassName,
            `${p.targets.b.selfClassName} ${q.selfClassName}`
          ]
        ]) {
          await page.setContent(
            `<style>${css}</style><section class="${parent}" x style="--paint:blue no-repeat"><span class="${target}" v w u>B</span></section>`
          );
          const readings = await page.locator('span').evaluate((el) => {
            const read = () => {
              const s = el.ownerDocument.defaultView.getComputedStyle(el);
              return [s.backgroundColor, s.backgroundRepeat];
            };
            const values = [read()];
            el.removeAttribute('v');
            values.push(read());
            el.parentElement.removeAttribute('x');
            values.push(read());
            el.setAttribute('v', '');
            values.push(read());
            return values;
          });
          assert.deepEqual(readings, [
            [redLast ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 255)', 'no-repeat'],
            ['rgb(255, 0, 0)', 'repeat'],
            ['rgb(0, 128, 0)', 'repeat'],
            ['rgb(0, 0, 255)', 'no-repeat']
          ]);
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function checkWrapAlias(browser) {
  const page = await browser.newPage();
  try {
    for (const aliasLast of [false, true]) {
      const alias = '.card[data-note] > .text{word-wrap:anywhere}';
      const authored = '.card .text:focus{overflow-wrap:break-word}';
      const native = '.text.text:focus{overflow-wrap:break-word}'; // ownership prefix adds strength, not a required parent
      const session = createGssCompilerSession({ projectRoot: '/p', atomizationFallback: 'error' });
      const update = session.replaceStylesheet({
        id: '/p/Wrap.gss',
        source: aliasLast ? authored + alias : alias + authored
      });
      assert.deepEqual(update.diagnostics, []);
      assert.equal(update.module.compilationMode, 'atomic');
      const { card } = update.module.scopeSchema.exports;
      for (const [css, parent, text] of [
        [aliasLast ? native + alias : alias + native, 'card', 'text'],
        [session.finalize().css, card.selfClassName, card.targets.text.selfClassName]
      ]) {
        await page.setContent(
          `<style>${css}</style><section class="${parent}"><span tabindex="0" class="${text}">longword</span></section>`
        );
        const readings = await page.locator('span').evaluate((el) => {
          const read = () => el.ownerDocument.defaultView.getComputedStyle(el).overflowWrap;
          const values = [read()];
          el.parentElement.setAttribute('data-note', '');
          values.push(read());
          el.focus();
          values.push(read());
          el.parentElement.removeAttribute('data-note');
          values.push(read());
          return values;
        });
        assert.deepEqual(readings, [
          'normal',
          'anywhere',
          aliasLast ? 'anywhere' : 'break-word',
          'break-word'
        ]);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkStructuralFunctionComposition(browser) {
  const page = await browser.newPage();
  try {
    for (const fn of ['is', 'not', 'where']) {
      for (const redLast of [false, true]) {
        const args = fn === 'not' ? '[q],[y][z]' : '[x],[y][z]';
        const red = `.p:${fn}(${args}) > .b{color:red}`;
        const blue = `.q${fn === 'where' ? '[v]' : '[v][w][u]'}{color:blue}`;
        const source = '.b{color:green}' + (redLast ? blue + red : red + blue);
        const session = createGssCompilerSession({ projectRoot: '/p' });
        const update = session.replaceStylesheet({ id: '/p/F.gss', source });
        assert.deepEqual(update.diagnostics, []);
        const { p, q } = update.module.scopeSchema.exports;
        for (const [css, parent, classes] of [
          [source, 'p', 'b q'],
          [
            session.finalize().css,
            p.selfClassName,
            `${p.targets.b.selfClassName} ${q.selfClassName}`
          ]
        ]) {
          await page.setContent(
            `<style>${css}</style><section class="${parent}" x><span class="${classes}" v w u>B</span></section>`
          );
          const readings = await page.locator('span').evaluate((el) => {
            const color = () => el.ownerDocument.defaultView.getComputedStyle(el).color;
            const values = [color()];
            el.removeAttribute('v');
            values.push(color());
            el.parentElement.removeAttribute('x');
            el.parentElement.setAttribute('q', '');
            values.push(color());
            el.setAttribute('v', '');
            values.push(color());
            return values;
          });
          assert.deepEqual(
            readings,
            [
              redLast ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 255)',
              'rgb(255, 0, 0)',
              'rgb(0, 128, 0)',
              'rgb(0, 0, 255)'
            ],
            `${fn}, redLast=${redLast}`
          );
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function checkEquivalentStructuralFunctions(browser) {
  const page = await browser.newPage();
  try {
    const red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)',
      green = 'rgb(0, 128, 0)';
    for (const fn of [':is([x],[y][z])', ':not([q],[y][z])', ':where([x],[y][z])', ':is([x])']) {
      for (const reverse of [false, true]) {
        const rules = [
          `.p${fn}${fn}:focus > .b{color:red}`,
          `.p${fn}:focus:focus > .b{color:blue}`
        ];
        const source = (reverse ? rules.reverse() : rules).join('');
        const session = createGssCompilerSession({ projectRoot: '/p' });
        const result = session.replaceStylesheet({ id: '/p/F.gss', source });
        assert.deepEqual(result.diagnostics, []);
        const { p } = result.module.scopeSchema.exports;
        const expected = fn.startsWith(':where')
          ? blue
          : fn === ':is([x])'
            ? reverse
              ? red
              : blue
            : red;
        for (const [css, parent, child] of [
          [source, 'p', 'b'],
          [session.finalize().css, p.selfClassName, p.targets.b.selfClassName]
        ]) {
          await page.setContent(
            `<style>span{color:green}${css}</style><div tabindex="0" x class="${parent}"><span class="${child}">B</span></div>`
          );
          const color = () =>
            page
              .locator('span')
              .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).color);
          assert.equal(await color(), green);
          await page.locator('[tabindex]').focus();
          assert.equal(await color(), expected, `${fn}, reverse=${reverse}`);
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function checkFunctionalCompositionOrder(browser) {
  const page = await browser.newPage();
  try {
    for (const fn of ['is', 'where', 'not']) {
      for (const redLast of [true, false]) {
        // Only [x] matches :is, but the unmatched [z][w] branch supplies its specificity.
        const argument = fn === 'not' ? '[z],[z][w]' : '[x],[z][w]';
        const red = `.a:${fn}(${argument}){color:red}`,
          blue = '.b[x][y]{color:blue}';
        const source = '.b[x]{color:green}' + (redLast ? blue + red : red + blue);
        const session = createGssCompilerSession({ projectRoot: '/p' });
        const update = session.replaceStylesheet({ id: '/p/T.gss', source });
        assert.deepEqual(update.diagnostics, []);
        assert.equal(update.module.compilationMode, 'atomic');
        const { a, b } = update.module.scopeSchema.exports;
        const expected = fn !== 'where' && redLast ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 255)';
        for (const [css, classes] of [
          [source, 'a b'],
          [session.finalize().css, `${a.selfClassName} ${b.selfClassName}`]
        ]) {
          await page.setContent(
            `<style>${css}</style><button x y class="${classes}">both</button>`
          );
          assert.equal(
            await page
              .locator('button')
              .evaluate((node) => node.ownerDocument.defaultView.getComputedStyle(node).color),
            expected,
            `${fn}, red last: ${redLast}`
          );
        }
      }
    }
  } finally {
    await page.close();
  }
}

async function checkQuotedGlobal(browser) {
  const page = await browser.newPage();
  try {
    const red = '.b:is([data-label=":global("]){color:red}',
      blue = '.b:focus{color:blue}';
    for (const redLast of [false, true]) {
      const source = redLast ? blue + red : red + blue;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({ id: '/p/Literal.gss', source });
      assert.deepEqual(update.diagnostics, []);
      for (const [css, classes] of [
        [source, 'b'],
        [session.finalize().css, update.module.scopeSchema.exports.b.selfClassName]
      ]) {
        await page.setContent(
          `<style>button{color:green}${css}</style><button class="${classes}"></button>`
        );
        const readings = await page.locator('button').evaluate((el) => {
          const color = () => el.ownerDocument.defaultView.getComputedStyle(el).color;
          const values = [color()];
          el.dataset.label = ':global(';
          values.push(color());
          el.focus();
          values.push(color());
          el.removeAttribute('data-label');
          values.push(color());
          return values;
        });
        assert.deepEqual(readings, [
          'rgb(0, 128, 0)',
          'rgb(255, 0, 0)',
          redLast ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 255)',
          'rgb(0, 0, 255)'
        ]);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkFunctionalAttributes(browser) {
  const source =
    '.button{color:black}.button:is([data-mode^="warn" i],.flag):not(:where([data-tags~="muted" i])){color:red}';
  const session = createGssCompilerSession({ projectRoot: '/p' });
  const update = session.replaceStylesheet({ id: '/p/F.gss', source });
  assert.deepEqual(update.diagnostics, []);
  assert.equal(update.module.compilationMode, 'atomic');
  const { button, flag } = update.module.scopeSchema.exports;
  for (const [css, classes, marker] of [
    [source, 'button', 'flag'],
    [session.finalize().css, button.selfClassName, flag.selfClassName]
  ]) {
    const page = await browser.newPage();
    try {
      await page.setContent(`<style>${css}</style><button class="${classes}">A</button>`);
      const readings = await page.locator('button').evaluate((node, local) => {
        const color = () => node.ownerDocument.defaultView.getComputedStyle(node).color;
        const values = [color()];
        node.dataset.mode = 'WARNING';
        values.push(color());
        node.dataset.tags = 'live MUTED';
        values.push(color());
        delete node.dataset.mode;
        delete node.dataset.tags;
        values.push(color());
        node.classList.add(local);
        values.push(color());
        return values;
      }, marker);
      assert.deepEqual(readings, [
        'rgb(0, 0, 0)',
        'rgb(255, 0, 0)',
        'rgb(0, 0, 0)',
        'rgb(0, 0, 0)',
        'rgb(255, 0, 0)'
      ]);
    } finally {
      await page.close();
    }
  }
}

async function checkOwnedCurrentConditions(browser) {
  for (const property of ['color', 'background-color']) {
    for (const deepLast of [true, false]) {
      const pressed = `.button[aria-pressed=true]{${property}:blue}`;
      const deep = `.panel .button{${property}:green}`;
      const source =
        `.button{padding-top:7px;${property}:black}.button:hover{${property}:red}` +
        (deepLast ? pressed + deep : deep + pressed) +
        `.panel .button[data-tone^="LOUD" i]:focus{${property}:purple}`;
      const session = createGssCompilerSession({ projectRoot: '/p' });
      const update = session.replaceStylesheet({ id: '/p/B.gss', source });
      assert.deepEqual(update.diagnostics, []);
      assert.equal(update.module.compilationMode, 'atomic');
      const { button, panel } = update.module.scopeSchema.exports;
      const page = await browser.newPage();
      try {
        // Neither button has a panel ancestor. Only the explicit deep scope gets panel declarations.
        await page.setContent(
          `<style>${session.finalize().css}</style><button>A</button><button>B</button>`
        );
        const [shallow, nested] = await page.locator('button').all();
        for (const [el, scope] of [
          [shallow, button],
          [nested, panel.targets.button]
        ]) {
          await el.evaluate((node, className) => {
            node.className = className;
          }, scope.selfClassName);
          const read = (prop) =>
            el.evaluate(
              (node, name) =>
                node.ownerDocument.defaultView.getComputedStyle(node).getPropertyValue(name),
              prop
            );
          assert.equal(await read('padding-top'), '7px');
          assert.equal(await read(property), el === shallow ? 'rgb(0, 0, 0)' : 'rgb(0, 128, 0)');
          await el.hover();
          await el.evaluate((node) => node.setAttribute('aria-pressed', 'true'));
          assert.equal(
            await read(property),
            el === nested && deepLast ? 'rgb(0, 128, 0)' : 'rgb(0, 0, 255)'
          );
          await el.focus();
          await el.evaluate((node) => node.setAttribute('data-tone', 'louder'));
          assert.equal(await read(property), el === nested ? 'rgb(128, 0, 128)' : 'rgb(0, 0, 255)');
        }
      } finally {
        await page.close();
      }
    }
  }
}

async function checkShadowSelectors(browser) {
  const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
  const result = session.replaceStylesheet({
    id: '/p/Shadow.gss',
    source: `.card::part(icon) {color:black}
      .card:hover::part(icon) {color:green}
      .card::part(icon):hover {color:red}
      .slot::slotted(.item) {color:blue}`
  });
  assert.deepEqual(result.diagnostics, []);
  const { card, slot, item } = result.module.scopeSchema.exports;
  const css = session.finalize().css;
  const page = await browser.newPage();
  try {
    await page.setContent(`<style>${css}</style>
      <x-card class="${card.selfClassName}" style="display:block;padding:30px">
        <span class="${item.selfClassName}">item</span>
      </x-card>`);
    const host = page.locator('x-card');
    await host.evaluate(
      (el, { css, slot }) => {
        el.attachShadow({ mode: 'open' }).innerHTML =
          `<style>${css}</style><span part="icon">icon</span><slot class="${slot}"></slot>`;
      },
      { css, slot: slot.selfClassName }
    );
    const color = (el) =>
      el.evaluate((node) => node.ownerDocument.defaultView.getComputedStyle(node).color);
    const icon = page.locator('[part="icon"]');
    await host.hover({ position: { x: 5, y: 5 } });
    assert.equal(await color(icon), 'rgb(0, 128, 0)');
    await icon.hover();
    assert.equal(await color(icon), 'rgb(255, 0, 0)');
    assert.equal(await color(page.getByText('item', { exact: true })), 'rgb(0, 0, 255)');
  } finally {
    await page.close();
  }
}

async function checkObservedAnchors(browser) {
  const page = await browser.newPage();
  try {
    const source = `
      .card:has(> .flag, > .alt):has([ready]) > p { color: var(--Tone, red) }
      .card:has(> .flag)::before { content: "flag" }
      .card:has(> .flag) > .title:has(> .icon) span { opacity: .5 }
      .card:has(> .flag) :global(.label) { padding-left: 7px }
    `;
    const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
    const update = session.replaceStylesheet({ id: '/p/Card.gss', source });
    assert.deepEqual(update.diagnostics, []);
    const names = update.module.scopeSchema.exports;
    const black = 'rgb(0, 0, 0)',
      red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)';
    for (const native of [true, false]) {
      const cls = (key) => (native ? key : names[key].selfClassName);
      const title = native ? 'title' : names.card.targets.title.selfClassName;
      const css = native ? source.replace(':global(.label)', '.label') : session.finalize().css;
      await page.setContent(`<style>body{color:black;--tone:green}${css}</style>
        <section class="${cls('card')}"><i></i><p>text</p>
          <div class="${title}"><b></b><span class="label">label</span></div>
        </section>`);
      for (const [flag, ready, icon, tone, expected] of [
        ['', false, false, '', [black, 'none', '1', '0px']],
        ['flag', false, true, '', [black, '"flag"', '0.5', '7px']],
        ['flag', true, false, '', [red, '"flag"', '1', '7px']],
        ['alt', true, true, 'blue', [blue, 'none', '1', '0px']],
        ['', true, true, 'blue', [black, 'none', '1', '0px']]
      ]) {
        const actual = await page.locator('section').evaluate(
          (node, args) => {
            const style = (el) => node.ownerDocument.defaultView.getComputedStyle(el);
            node.querySelector('i').className = args.flag;
            node.querySelector('b').className = args.icon;
            node.querySelector('b').toggleAttribute('ready', args.ready);
            node.style.setProperty('--Tone', args.tone);
            const span = style(node.querySelector('span'));
            return [
              style(node.querySelector('p')).color,
              node.ownerDocument.defaultView.getComputedStyle(node, '::before').content,
              span.opacity,
              span.paddingLeft
            ];
          },
          { flag: flag && cls(flag), ready, icon: icon ? cls('icon') : '', tone }
        );
        assert.deepEqual(actual, expected, css);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkInterleavedMedia(browser) {
  const page = await browser.newPage();
  try {
    const session = createGssCompilerSession({ projectRoot: '/p' });
    const id = '/p/Card.gss';
    const source =
      '@media (min-width:640px){.early{color:red}}' +
      '@media (min-width:1024px){.middle{color:blue}}' +
      '@media (min-width:640px){.late{color:red}}';
    assert.ok(session.replaceStylesheet({ id, source }).committed);
    const { early, middle, late } = session.getScopeSchema(id).exports;
    const names = [early, middle, late].map((node) => node.selfClassName);
    assert.equal(new Set(names).size, 3);
    const elements = Array.from(
      { length: 8 },
      (_, mask) =>
        '<div class="' + names.filter((_, bit) => mask & (1 << bit)).join(' ') + '"></div>'
    );
    await page.setContent(
      '<style>body{color:black}' + session.finalize().css + '</style>' + elements.join('')
    );
    for (const width of [500, 1280, 800, 1280, 500]) {
      await page.setViewportSize({ width, height: 480 });
      const actual = await page
        .locator('div')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).color)
        );
      assert.deepEqual(
        actual,
        elements.map((_, mask) =>
          width >= 640 && mask & 4
            ? 'rgb(255, 0, 0)'
            : width >= 1024 && mask & 2
              ? 'rgb(0, 0, 255)'
              : width >= 640 && mask & 1
                ? 'rgb(255, 0, 0)'
                : 'rgb(0, 0, 0)'
        )
      );
    }
  } finally {
    await page.close();
  }
}

async function checkMixedQueries(browser) {
  const page = await browser.newPage();
  try {
    const session = createGssCompilerSession({ projectRoot: '/p', namingMode: 'production' });
    const id = '/p/Mixed.gss';
    const red = 'rgb(255, 0, 0)',
      blue = 'rgb(0, 0, 255)';
    const markup = (a, b, c) => `<div class="${a} ${b}"></div><div class="${b} ${c}"></div>`;
    for (const [outer, middle] of [
      ['@supports (display:grid)', ''],
      ['@container tile (max-width:500px)', ''],
      ['@container tile (max-width:500px)', '@container page (min-width:1000px)'],
      ['@supports (display:grid)', '@container tile (max-width:500px)'],
      ['@media all', '@supports (display:grid)']
    ]) {
      const wrap = (condition, rule) => (condition ? `${condition}{${rule}}` : rule);
      const edge = (name) => wrap(outer, `.${name}{color:red;opacity:.8}`);
      const source = edge('a') + wrap(middle, '.b{color:blue}') + edge('c');
      const result = session.replaceStylesheet({ id, source });
      assert.deepEqual(result.diagnostics, []);
      const { a, b, c } = result.module.scopeSchema.exports;
      await page.setContent(`<style>body{color:black}${source}\n${session.finalize().css}</style>
        <main style="container:page / inline-size;width:1100px"><section style="container:tile / inline-size">
        ${markup('a', 'b', 'c')}${markup(a.selfClassName, b.selfClassName, c.selfClassName)}</section></main>`);
      for (const width of [450, 650, 450]) {
        const colors = await page.locator('section').evaluate((section, size) => {
          section.style.width = size + 'px';
          return Array.from(
            section.children,
            (node) => node.ownerDocument.defaultView.getComputedStyle(node).color
          );
        }, width);
        const hit = (query) => width <= 500 || !query.includes('tile');
        const expected = [hit(middle) ? blue : red, hit(outer) ? red : blue];
        assert.deepEqual(colors, [...expected, ...expected], source);
      }
    }
  } finally {
    await page.close();
  }
}

async function checkContainerStyleComments(browser) {
  const page = await browser.newPage();
  try {
    await page.setContent(
      '<style>.probe-hit{--p:1}.probe-miss{--p:2}@container style(--p:1){.probe-target{opacity:.25}}</style>' +
        '<div class="probe-hit"><span class="probe-target"></span></div>' +
        '<div class="probe-miss"><span class="probe-target"></span></div>'
    );
    const probe = await page
      .locator('.probe-target')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.ownerDocument.defaultView.getComputedStyle(node).opacity)
      );
    if (probe[0] !== '0.25' || probe[1] !== '1') {
      return;
    }

    const commented = '2px /*sp*/ 5px';
    const other = '2px /*other*/ 5px';
    const plain = '2px  5px';
    const cases = [
      [commented, plain, false],
      [plain, commented, false],
      [commented, commented, false],
      [commented, other, false],
      [commented, plain, true],
      [commented, commented, true],
      [commented, commented, false, 'initial-value', false],
      [commented, plain, false, 'initial-value', false],
      [plain, commented, false, 'initial-value', false],
      [commented, other, false, 'initial-value', false],
      [commented, commented, true, 'initial-value', false],
      [commented, commented, false, 'initial-value', true],
      [commented, plain, false, 'initial-value', true],
      [commented, commented, false, String.raw`\69nitial-value`, false]
    ];
    for (const [declValue, queryValue, nested, descriptor, compat = false] of cases) {
      const rule = nested
        ? `.b{@container style(--v: ${queryValue}){opacity:.25}}`
        : `@container style(--v: ${queryValue}){.b{opacity:.25}}`;
      const source = descriptor
        ? `@property --v{syntax:"*";inherits:true;${descriptor}:${declValue}}.a{opacity:1}${rule}`
        : `.a{--v:${declValue}}${rule}`;
      const session = createGssCompilerSession({
        projectRoot: '/p',
        namingMode: 'production',
        ...(compat ? { compatibilityTargetStages: [{ chrome: '120' }] } : {})
      });
      const result = session.replaceStylesheet({ id: '/p/StyleQuery.gss', source });
      assert.deepEqual(result.diagnostics, [], source);
      const { a, b } = result.module.scopeSchema.exports;
      const compiled = session.finalize().css;
      const results = [];
      for (const [css, parent, child] of [
        [source, 'a', 'b'],
        [compiled, a.selfClassName, b.selfClassName]
      ]) {
        await page.goto('about:blank');
        await page.setContent(
          `<style>${css}</style><div class="${parent}"><span class="${child}"></span></div>`
        );
        results.push(
          await page.locator('div').evaluate(
            (container, values) => {
              const span = container.firstElementChild;
              const read = () => span.ownerDocument.defaultView.getComputedStyle(span).opacity;
              const readings = [read()];
              for (const value of values) {
                container.style.setProperty('--v', value);
                readings.push(read());
              }
              container.style.removeProperty('--v');
              readings.push(read());
              return readings;
            },
            [plain, commented, other]
          )
        );
      }
      assert.deepEqual(results[1], results[0], `${source} → ${compiled}`);
    }
  } finally {
    await page.close();
  }
}

async function checkConditionalResources(browser) {
  const page = await browser.newPage();
  try {
    const definition = (value) => `@keyframes fade{from{opacity:${value}}to{opacity:${value}}}
      @property --tone{syntax:"<number>";inherits:false;initial-value:${value}}`;
    const base = definition('.2');
    const narrow = '@media (min-width:640px){' + definition('.4') + '}';
    const wide = '@media (min-width:1200px) and (orientation:landscape){' + definition('.8') + '}';
    const grid = '@supports (display:grid){' + definition('.4') + '}';
    const container = '@container (min-width:1px){' + definition('.8') + '}';
    const nested = '@supports (display:grid){' + wide + '}';
    const session = createGssCompilerSession({ projectRoot: '/p' });
    for (const [definitions, expected] of [
      [base + narrow + wide, ['0.2', '0.4', '0.8']],
      [base + wide + narrow, ['0.2', '0.4', '0.4']],
      [wide + narrow + base, ['0.2', '0.2', '0.2']],
      [grid + base, ['0.2', '0.2', '0.2']],
      [base + grid, ['0.4', '0.4', '0.4']],
      [container + base, ['0.2', '0.2', '0.2']],
      [base + container, ['0.8', '0.8', '0.8']],
      [nested + narrow + base, ['0.2', '0.2', '0.2']],
      [base + narrow + nested, ['0.2', '0.4', '0.8']],
      [base + '@supports not (display:grid){' + wide + '}', ['0.2', '0.2', '0.2']]
    ]) {
      const source = definitions + '.card{animation:fade 1s both paused}';
      const id = '/p/Motion.gss';
      assert.ok(session.replaceStylesheet({ id, source }).committed);
      const cls = session.getScopeSchema(id).exports.card.selfClassName;
      for (const [css, name] of [
        [source, 'card'],
        [session.finalize().css, cls]
      ]) {
        await page.setContent(
          `<style>${css}</style><main style="container-type:inline-size"><div class="${name}"></div></main>`
        );
        for (const i of [0, 1, 2, 1, 0]) {
          await page.setViewportSize({ width: [500, 800, 1280][i], height: 480 });
          const values = await page.locator('div').evaluate((node) => {
            const style = node.ownerDocument.defaultView.getComputedStyle(node);
            return [style.opacity, style.getPropertyValue('--tone')];
          });
          assert.deepEqual(values, [expected[i], expected[i]]);
        }
      }
    }
  } finally {
    await page.close();
  }
}
