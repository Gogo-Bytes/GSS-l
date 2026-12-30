# GSS 支持范围与验证记录

GSS-l 当前处于未发布的 **V2 架构基线**（[V2 架构说明](ARCHITECTURE.md)）。全仓 12 个工作区包均已活跃，覆盖 `@gss-l/compiler`（本地样式原子化、原生规则保留与跨文件复用）、`@gss-l/react`（构建期零运行时静态路径字符串折叠）以及基于 `@gss-l/integration-preparation` 共享宿主核心层构建的四大宿主插件：`@gss-l/vite`、`@gss-l/webpack`、`@gss-l/rspack` 与 `@gss-l/rsbuild`（生产模式统一零运行时擦除）。历史架构演进背景见[架构方向](ARCHITECTURE-DIRECTION.md)与[属性排序设计](PROPERTY-ORDER-DESIGN.md)。

## V2 核心契约概览

- [同规则简写回退](https://github.com/Gogo-Bytes/GSS-l/issues/83)保留被未展开简写覆盖的长手声明，也支持多个单边简写覆盖 `border-color` 的组合。浏览器拒绝新值时仍可使用原值。安全展开和跨规则回退的边界不变。
- [不同作用域的声明顺序](https://github.com/Gogo-Bytes/GSS-l/issues/84)在同模块内保留等距、同权竞争的源码顺序。浏览器裁决实际距离。
- [统一条件分级与查询块合并](https://github.com/Gogo-Bytes/GSS-l/issues/85)覆盖同模块内普通声明、媒体、功能和容器查询的交错竞争。最终产物按已排定顺序共享相邻原子的查询前缀。

- **CSS 原子化与跨文件复用**：废除旧版白名单门卫错误（`GSS1101`、`GSS1105`、`GSS1204`、`GSS1205`、`GSS1206`）与整文件非原子化回退（`GSS1104`）。未登记属性、厂商前缀、未来新属性、共存等权重状态（`:hover` vs `:focus`）、跨 `all: unset` 重置与兼容展开序列全部通过 `Bucket + OrderSlot` 机制直接原子化并支持跨文件去重复用。CSS 语法错误（`GSS1001`）、未支持的 @ 规则（`GSS1002`）、字体名首尾空格（`GSS1003`）、全局资源冲突（`GSS1301`）、工程路径／哈希冲突／非法兼容目标（`GSS1401`–`GSS1403`）与非法显式资产绑定（`GSS1501`）拒绝提交。
- **自然选择器与 `:global` 语义**：`.class` 默认本地作用域路径；裸标签／属性／伪类（如 `.card p`、`.card > ul > li:first-child`）无需包裹 `:global()`；`:global(.cls)` 仅用于引用外部全局类名；不含本地类的纯全局规则（如 `body`、`*, *::before`、`:root`）原样作为全局样式输出。
- **零配置条件与层叠层**支持 `@media`、`@supports`、`@container`、具名和匿名 `@layer`。同槽媒体或同类容器查询默认先排简单断点（`max-width` 降序、`min-width` 升序），再排复杂查询。[条件排序](PROPERTY-ORDER-DESIGN.md#responsive-condition-order)支持通过 `config.conditions` 指定顺序，具名层顺序可通过 `config.layers` 指定。
- **匿名层和原生作用域**支持在匿名层中正常导出本地类，输出保留各自独立的匿名块。`@scope (.panel) to (.stop)` 的根和边界使用 `styles.panel`、`styles.stop` 中的本地标记，内部的 `.card` 使用 `styles.card`。详见[复用边界](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)。
- **纯零运行时构建期替换**：`styles.card.title`、`styles['card-header']` 与不可变别名在编译期直接折叠为类名字符串字面量，生产包 `.gss` 运行时对象体积为 0；未知静态路径替换为空串 `""` 并打终端警告 `GSS2001`，[多级不可变别名](../adapters/react/test/transform-react-gss-usage.test.ts)沿用直接路径的诊断，动态下标（`styles[key]`）、写入样式路径或裸对象逃逸报错 `GSS2002`，跨模块同元素组合保留警告 `GSS2107`。

<a id="css-coverage"></a>

## CSS 处理边界

- **[选择器同权保序 #80](https://github.com/Gogo-Bytes/GSS-l/issues/80)**。取消 ADR-0013 的隐式细化优先级。相邻和普通兄弟、直接子元素和后代、零权重条件与基础规则在同一模块内按[原生权重与源码顺序](PROPERTY-ORDER-DESIGN.md#native-selector-order)竞争。静态路径组合和纯全局默认顺序不变。
  - 三款浏览器各对照 12,850 组选择器，基线 `e87194a` 每款有 29 组差异，修复后为 0。另测 12 份样本的 108 组页面状态，计算样式与原生一致。Pico CSS 剔除了未支持的 `@-moz-document`，并用完整原表核对样本页面。纯全局 `[data-x]` 与本地 `.c` 的顺序仍按[全局规则契约](PROPERTY-ORDER-DESIGN.md#global-before-local)处理。
  - 生产模式对比，以 `1 − manifest 规则数 / origins 总数` 统计剪枝后来源的复用率。12 份样本分别编译后合计 22,879 个来源，规则从 21,895 增至 21,904，复用率从 4.30% 变为 4.26%。CSS 原文从 2,416,745 增至 2,417,099 字节，逐份 gzip（9）合计从 349,541 降至 348,641 字节，Brotli（11）从 275,697 降至 275,098 字节。压缩收益随内容和顺序变化。新增规则中 Mantine 占 8 条，defaultSettingsView 占 1 条。例如 Mantine 的 `.a{display:block}.a:where([data-hidden]){display:none}.b{display:block}`，两类同时挂载时应显示。旧版让前后两条 `block` 共用一个位置，导致元素被隐藏。
  - 同一会话的设计系统样本（重置样式和 24 个组件）维持 696 个来源、79 条规则，其中 31 条跨模块共享。若 24 个模块交替把 `.btn:where([data-active])` 写在 `.btn` 前后，需要两种相反的输出顺序，规则从 2 条增至 4 条。

- **[深路径的结构声明](https://github.com/Gogo-Bytes/GSS-l/issues/78)**。静态前缀后的子元素和兄弟声明按[路径契约](ARCHITECTURE.md#class-mark)参与深路径组合，仍检查真实 DOM。
- **[保留选择器的顺序](https://github.com/Gogo-Bytes/GSS-l/issues/79)**。引用本地类的保留选择器与原子按[模块规则](PROPERTY-ORDER-DESIGN.md#global-before-local)排序。纯全局规则仍先输出。

- <a id="class-mark"></a>**[同一类共用一个身份 mark](ARCHITECTURE.md#class-mark)**。同文件内按本地类名绑定，跨文件共享后代声明时保留每个本地锚点。[编译器回归](../compiler/test/v2-zero-blocking-contract.test.ts)覆盖六级标题的 18 个声明分支、跨模块聚合和撤销。[浏览器回归](../tests/browser/current-condition-check.mjs)覆盖两层都用 `styles.p.p` 时的命中、移除属性和插入中间元素后的失效。

- **带条件的祖先**。[重复来源对照](../tests/browser/fixtures.ts)中，`.a:disabled .b .c` 只有在禁用的 `.a` 内存在包住 `.c` 的 `.b` 时才命中。`.b` 只出现在该祖先外面时，目标保持黑色。

- **同名属性和状态**。原子化分别保留 `[disabled]` 与 `:disabled`、`[checked]` 与 `:checked`。在 [Bootstrap 复选框回归](../tests/browser/current-condition-check.mjs)中，直接禁用输入框或禁用父级 `fieldset` 都应使后续标签透明度变为 0.5。

- **[来源标记组合 #77](https://github.com/Gogo-Bytes/GSS-l/issues/77)**。深路径包含兼容的来源标记，输入框单用 `styles.form.field` 即可触发 `.field:disabled ~ .label`。React + Vite 生产预览在 Chromium、Firefox、WebKit 分别验证禁用、启用和交换顺序，标签透明度依次为 0.5、1、1。回归还覆盖中间节点、重复名称、伪元素、外部目标和 `:has()`，见[路径契约](ARCHITECTURE.md)。

- **真实样本**。整表检查 Bootstrap 5.3.3、Bulma 1.0.4、GitHub Markdown CSS 5.8.1、Mantine Core 7.17.8、Tailwind CSS 4.1.17 Preflight、Playwright Core 1.58.2 的五份界面 CSS 和 playground 的 `screen.css`，11 份均编译成功且本地类名集合吻合。第 12 份 Pico CSS 2.1.1 因 `@-moz-document` 明确报 `GSS1002`。
- **组件对照**。Chromium 145、Firefox 146、WebKit 26 分别在三个视口和状态组合下对照完整原生样式与生产输出。11 份使用整表编译结果，Pico 仅在测试副本中移除上述厂商块。修复了深路径缺少本地引用标记导致的按钮组间距、圆角和代码块最小高度差异。[精简回归](../tests/browser/current-condition-check.mjs)还覆盖禁用表单项的[深路径来源标记](ARCHITECTURE.md)。样本通过仅针对所测 DOM 和状态。
- **现代函数**。独立探针改变主题、视口和变量，并排除无样式时结果相同的场景。18 组中有 16 组在上述三个引擎均生效且与原生一致，包括相对颜色、`color-mix()`、`light-dark()`、`round()`、`clamp()` 和 `env()`。另两组 `width: attr(data-gap px, 3px)` 和 `if(style(--state: active): 40px; else: 20px)` 仅在该版本 Chromium 生效。

- [嵌套父选择器有效性 #87](https://github.com/Gogo-Bytes/GSS-l/issues/87) 由浏览器判定。普通父列表中有不支持的分支时，子规则不能因展开成 `:is()` 而生效。显式 `:is()` 和 `:where()` 仍允许忽略无效选项。
- [自定义属性与 `@container style()` 内部注释 #88](https://github.com/Gogo-Bytes/GSS-l/issues/88) 保留自定义属性、`@property` `initial-value` 与 `style()` 参数块（含原生嵌套）的内部注释并纳入原子／资源身份与冲突检查，避免误共享或匹配反转；普通声明、其他描述符、非相关条件与既有尾部空白／无意义尾部注释策略不变。浏览器对照独立读取原生样式，未通过 style 查询功能探针的引擎跳过。
- [嵌套属性条件与转义类名](ARCHITECTURE.md)中的竖线不再导致整块样式丢失。Chromium、Firefox 和 WebKit 均已对照原生嵌套规则，核对 `[lang|=en]`、`[data-key="a|b"]`、`.a\|b` 在切换属性后对变量、简写和长手的影响。这项验证不涉及命名空间聚合。
- [选择器参数](ARCHITECTURE.md)中的 `1.5px` 不再生成名为 `5px` 的导出，保留选择器里的 View Transition 名称也不再改写为本地类。
- [Lightning CSS 分项对照](PROPERTY-ORDER-DESIGN.md#lightning-probe)可独立验证现有拆分语法。生产编译器仍使用原有安全拆分约束。
- **[未支持的 @ 规则](ARCHITECTURE.md#css-admission)**。顶层、条件内和样式内的未知块或语句都会在嵌套展开前报 `GSS1002`，例如 `@-moz-document`、`@future`、`@apply`。请检查拼写和 GSS 版本，确需新语法时提交最小复现。Vite 开发期保留上次成功的样式，修正后恢复更新。生产构建会失败。
- **已识别的 @ 规则**包括条件与层（`@media`、`@supports`、`@container`、`@scope`、`@starting-style`、`@layer`），顶层语句（`@charset` 作为编码信息处理，`@import`、`@custom-media` 保留），以及 `@font-face`、`@property` 和 `@keyframes`。动画还识别 `-webkit-`、`-moz-`、`-o-`、`-ms-` 前缀。
- `@page` 和页边框规则、`@font-feature-values` 和字体特性子规则、`@counter-style`、`@font-palette-values`、`@position-try`、`@view-transition`、`@color-profile` 保留原生结构。规则名与所在上下文均需受支持。例如 `.card { @media all { @font-face { … } } }` 会报错。此检查不验证每个描述符或目标浏览器的支持情况。
- 模块标记为 `atomic` 时仍可包含 `manifest.preservedRules`。纯全局规则和需要保留原生结构的选择器可以和本地原子共存。选择器中的本地类可改写为作用域标记。
- [本地路径与伪元素](ARCHITECTURE.md)支持把不同媒体条件或层里的 `.title` 和 `.title::before` 组合到已声明的 `styles.panel.title`。保留 `::part(icon):hover` 的状态位置，`::slotted(.item)` 导出本地 `item`。使用 Shadow DOM 时仍需将对应样式放入正确的样式树。
- CSS 解析与嵌套使用 PostCSS 工具链。属性写入依据 [Webref 生成表](../compiler/src/domain/webref-effects.generated.ts)和补充规则，[安全拆分](../compiler/src/domain/expand-safe-box.ts)另行判断。配置兼容目标时才使用 [Lightning CSS](../compiler/src/infrastructure/lightning-compatibility-transformer.ts) 做兼容转换。三引擎[属性写入审计](PROPERTY-ORDER-DESIGN.md#possible-writes)检查排序遗漏和剪枝所依赖的简写重置，最终计算值仍由浏览器验证。

- [模块内分级](PROPERTY-ORDER-DESIGN.md#rank-plan)已按 [#73](https://github.com/Gogo-Bytes/GSS-l/issues/73) 实施。默认 rank 1，合并安全的同值写入后分级。同级条件顺序已能保证作者顺序时不升级。正反断点的两模块共享三个版本。显式配置与源码冲突的最终优先级仍待决定。
- **[项目级 `@property` 注册](ARCHITECTURE.md#property-registration)**。同名条件注册及其基础定义必须集中在一个 `.gss` 文件。分散到多个模块会报 `GSS1301`，包括两个模块共享相同基础定义再分别添加条件的情况。已纳入资源规划的相同顶层无条件注册仍可去重。组件可以在任意文件中赋值、使用 `var()`，不必重复注册。
- **[动画名的单文件定义](ARCHITECTURE.md#keyframes-ownership)**。同一会话内，跨文件定义同名 `@keyframes` 会报 `GSS1301`，包括相同源码、带引号或转义的同名定义和已支持的厂商前缀。动画名保留原名，其他文件可直接引用。Vite 生产构建只在入口可达的模块中检查冲突，包括懒加载依赖；开发期最后一个引用方可以切换定义文件，切换失败时保留旧样式。
- **[字体家族的单文件定义](ARCHITECTURE.md#font-family-ownership)**。同一会话内将一个家族的 `@font-face` 分散到多个文件会报 `GSS1301`，包括不同字重、互不相交的字符范围及重复定义。任意文件均可引用。顶层和条件内的字体共同按源码位置输出。[编译器回归](../compiler/test/compiler-session.test.ts)覆盖定义顺序及去重；[Vite 开发](../integrations/vite/test/dev-assets.test.ts)和[生产构建](../integrations/vite/test/production-assets.test.ts)覆盖失败保留、修复、懒加载和定义文件切换。
- <a id="font-family-whitespace"></a>**[字体名首尾空格](ARCHITECTURE-DIRECTION.md#font-face-order)**。编译器在所有宿主上统一报 `GSS1003`，指向原文中的字体名。`"Brand "` 和 `Brand\20` 都会被拒绝，`"Brand New"` 和 `"Brand  New"` 仍是两个不同的家族。见[原文定位与回滚测试](../compiler/test/diagnostic-ranges.test.ts)和 [Vite 构建及热更新测试](../integrations/vite/test/diagnostic-location.test.ts)。
- [同文件同层的同名资源 #86](https://github.com/Gogo-Bytes/GSS-l/issues/86) 中，`@keyframes` 与 `@property` 分别保留未配置的媒体、功能和容器查询与无条件定义的竞争顺序。先写 640px 的 0.4，再写 1200px 横屏的 0.8，1280px 横屏下两者均为 0.8。顺序互换均为 0.4。同模块、同上下文的冲突诊断保持不变。
- GSS 采用[静态层序](PROPERTY-ORDER-DESIGN.md#static-layer-order)。条件内首次出现的层也参与登记，视口变化不改变层序。可通过 `config.layers` 显式指定顺序。
- [跨规则的 `all`](PROPERTY-ORDER-DESIGN.md#cross-rule-all) 默认先于具体属性输出。上一层为红色时，本层的 `.card { color: blue } .card { all: revert-layer }` 在 GSS 中显示蓝色。需要回退到红色时，将两条声明按原顺序写入同一规则。
- [可能竞争的兼容属性](PROPERTY-ORDER-DESIGN.md#possible-writes)保留各自的拼写和必要顺序。`background-blend-mode:multiply; background:red` 保留两条声明，浏览器决定重置行为。旧式逻辑属性仍遵守 GSS 逻辑在前、物理在后的顺序。
- [选择器权重与复用](PROPERTY-ORDER-DESIGN.md#atomic-class-weight)按声明原有路径和展开前的 `:is()` 最大权重计算。普通本地类与 `*.类名` 同权重，同一深路径增删无关状态规则时权重保持不变。
- **按负责人决定暂缓[跨规则回退](PROPERTY-ORDER-DESIGN.md#cross-rule-fallback)**。同一个选择器分别写两条规则时，前一个值可能被剪掉。需要兼容不支持新值的浏览器时，将回退值和新值写在同一规则中。
- 字符串和 `url()` 形式的 [`@import`](PROPERTY-ORDER-DESIGN.md#stylesheet-header) 保留分号、条件和前置层顺序。四个宿主已接入[按用途发现和绑定资源](ARCHITECTURE.md#asset-dependencies)的接口。同一地址的导入和普通资源可分别绑定，外部 CSS 保留原类名。Rspack 原生 CSS 同时以两种用途引用一个 CSS 文件时，将所有 `.css` 强制设为 `type: "css"` 可触发宿主崩溃，纯 CSS 也能复现。通过 `oneOf` 优先将 `dependency: "url"` 分给 `asset/resource` 后构建通过。
- **外部 CSS 递归依赖与前置层序**。
  - **Vite 7.3.6**：[stylesheet-assets.ts](../integrations/vite/src/stylesheet-assets.ts) 与 [production-assets.ts](../integrations/vite/src/production-assets.ts) 递归扫描并改写本地外部 CSS 的静态 `@import`、`url()` 与 `image-set()`，保留原生 `@import` 链、条件与层序；[dev-assets.ts](../integrations/vite/src/dev-assets.ts) 严格校验资产路径文件名并按内容哈希自底向上刷新，保留缺失/语法错误时的 LKG 回退；生产态覆盖 `base: './'`、自定义资产目录、`virtual:gss.css?url`、菱形去重、投机模块排除、`publicDir` 边界与 watch 重建。循环 `@import` 与外部 CSS 反向导入 `.gss` 明确报错拒绝；外部 CSS 不经过用户 PostCSS / Lightning CSS 预处理器或裸包名解析。
  - **webpack 5.112.2 / Rspack 2.3.0 / Rsbuild 2.3.0**：原生 CSS 管线跟随本地二级 `@import` 与 `url()`（webpack 与 Rspack 回归另覆盖 watch 增量重建），并通过 [bundler-loader.ts](../integrations/shared/src/bundler-loader.ts) 将位于本地 `@import` 之前的 `@layer ...;` 头声明转为内容寻址虚拟导入，避免宿主将 `@import` 抽入入口 CSS 时反转 `@layer cards, theme;` 注册顺序；循环 `@import` 由各自宿主原生管线决定（未在三宿主自动化回归中锁定）。回归见 [Vite 开发](../integrations/vite/test/dev-assets.test.ts)、[Vite 生产](../integrations/vite/test/production-assets.test.ts)、[webpack](../integrations/webpack/test/public-entry.test.ts)、[Rspack](../integrations/rspack/test/css-isolation.test.ts) 与 [Rsbuild](../integrations/rsbuild/test/css-isolation.test.ts)。
- [嵌套作用域](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)按最近的父样式规则解析起点。在 `@scope (.a) { .b { @scope (&) { color: red } } }` 中，编译后仅内层 `.b` 及其继承者变红。原生写法在 Chromium 145 上还会使外层 `.a` 变红。Firefox 146、WebKit 26 的原生结果和三引擎的编译结果一致。
- **暂缓 `@namespace` 聚合**。默认命名空间和同名前缀在不同文件中的隔离方式未确定，含该声明的模块报 `GSS1002`。

## 全局规则与本地类的默认顺序

同一模块中，纯全局规则先输出，本地原子后输出。其他层叠因素相同时，`.card` 优先于 `[data-x]`，即使属性选择器写在后面。这是 GSS 的[默认排序契约](PROPERTY-ORDER-DESIGN.md#global-before-local)。在两条相同的本地声明之间插入纯全局规则，两条声明仍可共享同一个原子。

## 怎样读验证记录

记录只证明指定提交和场景。`corepack pnpm verify` 不含浏览器验收；一次 Chromium 专项通过也不代表其他引擎、宿主或整个测试集通过。

| 产品提交 | 已有证据 | 没有证明什么 |
| --- | --- | --- |
| [#73](https://github.com/Gogo-Bytes/GSS-l/issues/73) | macOS 上 `pnpm verify` 通过 63 个文件、2,908 项测试。Chromium 的浏览器和 Playground 检查通过。三引擎原子排序验收通过，最终构建重放 1,696 份快照一致。交错媒体与条件资源的独立对照见[回归证据](PROPERTY-ORDER-DESIGN.md#实施与回归证据)。 | 只保证模块内已定义的竞争语义。小模型的复用数量不能外推为全项目最少规则。 |
| `1deac68` | macOS 通过 `pnpm verify`（63 文件、2,883 项测试）、Chromium 的 `browser:check` 和 `playground:check`。三引擎核对嵌套条件命中与失效、零权重、注册变量动画与层回退。React + Vite 7.3.6 生产构建在 Chromium 核对三种视口与容器宽度组合。 | Chromium 145 对[嵌套作用域声明](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)使用显式零权重写法作对照。资源、层序和跨规则重置的差异见[处理边界](#css-coverage)。未重跑原子排序、Article 或 Task Board 专项。 |
| `4276ba5`（含 `a3ab983`） | macOS 通过 `pnpm verify`（63 文件、2,882 项测试）、`browser:check`、`playground:check` 和 React + Vite 7.3.6 生产验证。三引擎各通过 162 对精确图像比较，1,696 份编译快照与最终构建一致。每个引擎另核对 94 组选择器、声明与内容、64 组属性竞争及动态 `:has()`。 | Chromium 的 1,452 组简写与 404 组别名专项核对 CSSOM 声明，未穷举所有属性值。三引擎按各自支持情况对照，横排 LTR 的 `margin-left` 与 `-webkit-margin-start` 按 GSS 预期判定。未重跑 Article 或 Task Board。 |
| `bad9e83` | macOS 通过 `pnpm verify`（63 文件、2,851 项测试）、Chromium 的 `browser:check` 和 `playground:check`。React + Vite 7.3.6 的 6 个生产样例验证通配符、`:is()`、嵌套和深路径。三引擎原子排序各通过 162 对精确图像比较，保存的 1,696 份编译快照与最终构建一致。 | Chromium 专项中 88 组选择器、声明与内容对照一致。另测 2,070 组选择器竞争，交换模块注册顺序结果不变，其中 21 组因 GSS 的同权重条件细化顺序与原生 CSS 不同。未覆盖所有组合，[跨规则回退](#css-coverage)仍暂缓。未重跑 Article 或 Task Board。 |
| `7063a0e` | macOS 通过 `pnpm verify`（63 文件、2,846 项测试）、Chromium 的 `browser:check` 和 `playground:check`。React + Vite 7.3.6 的 6 个生产样例验证直接导入、层序、转义层名和嵌套作用域。Chromium、Firefox、WebKit 各通过 162 对原子排序精确图像比较。 | 650 个属性名分别用 `inherit` 检查导出和输出。Chromium 接受的 521 个属性共 1,996 组单声明 CSSOM 对照一致，未覆盖全部属性值与组合。命名空间、递归资源和嵌套作用域差异见[处理边界](#css-coverage)。未重跑 Article 或 Task Board。 |
| `9e379ef` | macOS 通过 `pnpm verify`（63 文件、2,838 项测试）。Chromium 通过 `browser:check`、`playground:check`，并在 React + Vite 7.3.6 生产构建中验证匿名层、本地作用域和两者组合的颜色。具名层和标签根对照保持一致。Chromium、Firefox、WebKit 通过原子排序验收，每个引擎完成 162 对精确图像比较。 | 匿名层及 `@scope` 新增浏览器对照只在 Chromium 运行。全局与局部规则的同权重竞争仍可复现。未重跑 Article 或 Task-board。 |
| `841cfd8`（验收脚本 `c346684`） | macOS 和 Linux 均通过 `pnpm verify`（63 文件、2,831 项测试）。Chromium 通过 `browser:check`、`playground:check` 及六组 React + Vite 生产构建对照。交换模块顺序后，按钮和响应式卡片颜色与原生 CSS 一致。Chromium、Firefox、WebKit 均通过原子排序验收，每个引擎完成 162 对精确图像比较和 6 个外部选择器场景。 | 六组生产构建对照只覆盖 Vite 7.3.6。三引擎验收范围限于原子排序，未重跑 Article 或 Task-board。 |
| `63656f2` | 全仓 `pnpm verify`（54 文件 / 2,786 项单测）、`browser:check`（133 样例 / 1,304 对比 / 38 负向对照）、`playground:check`、三引擎（Chromium 145 / Firefox 146 / WebKit 26）`article:check` 与 `task-board:check` 全量通过（0 条 preserved 规则，生产包 `.$class` 检索为 0）。 | 未覆盖已冻结的 Webpack / Rspack / Rsbuild 宿主与未排期的性能基准。 |
| `96c1328` | Chromium 专项分别核对了[声明竞争](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513134725)、[裸标签后代与显式 global](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513170695)、[逻辑边框的 LTR / RTL 行为](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513381019)。 | 历史 V1 专项记录，不代表后续提交。 |

## 维护说明

更多历史状态可通过 Git 提交记录追溯；当前待办与阶段入口见 [NEXT-STAGE](NEXT-STAGE.md)。
