# GSS-l V2 架构与核心契约

**设计原则：让编译器承担能静态检查的团队约定。** GSS 保留 CSS 的表达能力，但不追求复现所有依赖隐式顺序的行为。遇到容易造成全局污染或意外覆盖的写法，优先明确作用范围和归属；能判定违反契约时，指出冲突位置和改法，不让开发者靠文件命名、导入顺序或人工审查维持正确性。具体约束按能力分别定义，例如下文的[注册属性](#property-registration)。

## 一、 四条核心产品契约

<a id="css-admission"></a>

1. **CSS 覆盖与编译边界**
   - 完整覆盖标准 CSS 是长期目标。编译成功、导出可用、浏览器效果正确需要分别验证。当前边界见[支持范围](STATUS.md#css-coverage)。
   - 在展开嵌套前检查源码中的 @ 规则。未支持的块或语句（如 `@future { .card { … } }`、`.card { @apply foo; }`）报 `GSS1002`，指出规则、文件和原始位置。无法确定内部类的作用域或声明顺序时，禁止猜测、原样输出或静默删除。没有宽松模式。
   - `GSS1001` 表示语法错误，`GSS1003` 表示[字体名首尾有空格](#font-family-ownership)。这些解析错误均阻止提交本次样式和资产，开发期保留上次成功结果，修正后重新编译，生产构建失败。
   - 未登记属性、厂商前缀声明、自定义属性、未知函数和动态值仍可参与原子化。能安全改写本地类的复杂选择器仍可保留原生结构。新增 @ 规则支持时，须明确内部语义并补充相应的作用域、输出与匹配验证。
   - 废除属性准入白名单、废除选择器形态卡口（`GSS1101`）、废除同强度多状态歧义阻断（`GSS1205`）与逻辑/物理属性混用阻断（`GSS1206`）。
   - 同一规则内，未展开简写覆盖另一条声明的效果且还有其他写入时，保留两者，浏览器判断简写值能否生效。安全展开、同名回退组和跨规则剪枝沿用原策略。
2. **自然的作用域与 `:global` 边界**
   - 选择器中的 `.class` 默认视为本地作用域节点，构成静态路径（如 `.card .title` 对应 `styles.card.title`）；无条件前缀段按有序子序列参与编译期组合，不要求真实 DOM 祖先。
   - 已声明路径在模块内共享。若基础样式声明 `.panel .title`，媒体条件或其他层内的 `.title` 和 `.title::before` 都挂到 `styles.panel.title`。匹配仍保留各自的条件和层，剪枝只在同一上下文内进行。结构关系不会因此变成静态祖先关系。
   - 保留选择器、`:has()` 观察对象和 `@scope` 边界引用本地类时，同模块内以该类结尾的路径都携带引用标记。例如 `.doc .block pre:has(+ .copy)` 可识别 `styles.doc.block` 上的 `block`。
   - **路径选样式。** [深路径组合](https://github.com/Gogo-Bytes/GSS-l/issues/77)按末名相同、前缀为有序子序列的规则选择适用声明。`styles.form.field` 包含 `.field` 和 `.form .field` 的有效样式，排除 `.other .field` 专属声明和已被覆盖的浅层声明。对 `.field:disabled ~ .label`，输入框只写 `styles.form.field`，标签写 `styles.field.label`，浏览器检查禁用状态和兄弟关系。
   - <a id="class-mark"></a>**mark 表示本地类身份。** 同一 GSS 文件内，同一个本地类在所有路径和选择器中共用一个身份 mark。声明可独立拆成 atom，不能因声明数量或选择器分支增加身份标记。例如 `.content h1` 到 `.content h6` 共用 `.content` 的 mark。一个 mark 不限制元素携带的样式原子数量。见[验证记录](STATUS.md#class-mark)。
   - `.card:hover::part(icon)` 和 `.card::part(icon):hover` 分别检查宿主与部件的状态。不同参数或状态仍可能匹配同一个部件，排序考虑这种竞争，剪枝保留完整选择器的区别。`.slot::slotted(.item)` 使用本地 `styles.item` 标记，`::slotted(:global(.item))` 使用外部类。见[Shadow DOM 对照](../tests/browser/current-condition-check.mjs)。
   - **[结构声明也参与深路径组合](https://github.com/Gogo-Bytes/GSS-l/issues/78)。** `.a .b > .c` 中的静态前缀限定声明归属。`styles.wrap.a.b.c` 和 `styles.a.b.c` 都取得同一条关系声明，`styles.b.c`、`styles.b.a.c` 不取得。对 `>`、`+`、`~` 和伪元素都保留原有 DOM 检查。深路径不增加选择器权重。
   - **条件之后保留完整选择器。** 从第一个带状态或属性等 DOM 条件的节点，或第一条显式结构边的起点（取较早者）开始，保留其后的每个节点和组合符。例如 `.form .a:disabled .b .c` 的 `.form` 选择样式路径，`.b` 必须在禁用的 `.a` 和目标 `.c` 之间真实存在。不能把这条规则与 `.a:disabled .c` 视为同一匹配条件。
   - **真实结构由浏览器判断。** 导出路径不指定元素只能充当父节点或子节点。对 `.p[x] > .p[y] strong`，即使两层都用 `styles.p.p`，只要外层有 `x`、内层有 `y` 且为直接子元素，内层的 `strong` 后代就应命中。去掉 `x` 或在两层之间插入无关节点则不命中。对 `.p + .p`，中间元素既是前一对的目标，也能作为后一对的来源。
   - 解析器把函数参数中的点号标为 class 时，编译器还会检查 CSS 词法。比如 `:future(1.5px, .item)` 只改写 `.item`，转义数字开头的类仍能导出。`::view-transition-old(*.hero)` 中的 `hero` 属于过渡名称匹配，原子和保留选择器都不把它当作 DOM class。
   - `:global(.cls)` 仅用于显式引用外部普通全局类名。
   - [嵌套子规则继承父选择器的有效性](https://github.com/Gogo-Bytes/GSS-l/issues/87)。展开引入的 `:is()` 不能使原本无效的普通父列表部分生效。
   - 嵌套选择器中的 `[lang|=en]`、`[data-key="a|b"]` 与 `.a\|b` 均按原生语义解析。`.box { & > .a\|b { … } }` 与 `.box > .a\|b { … }` 生成相同的 `styles.box['a|b']`，仍要求直接子元素关系。展开时保留嵌套块前后的声明次序和各自的源码位置。
   - `@scope (.panel) to (.stop) { .card { … } }` 的根和边界均绑定本地标记，分别挂载 `styles.panel` 与 `styles.stop`。内部仍使用 `styles.card`。浏览器根据真实 DOM 判断作用域，`@scope` 不会自动增加路径前缀。外部根可以写成 `@scope (:global(.panel))`。
   - `.panel { @scope (&) { color: red } }` 用父选择器绑定作用域起点。直接写在作用域中的声明以零权重匹配作用域根。详见[嵌套和声明顺序](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)。
   - **裸标签与原生选择器免包装**：`.card p`、`.card > ul > li` 等无需手写 `:global()`，自动以本地锚点绑定并保留原生尾部选择器。
   - **锚点上的 `:has()`** 保留在原节点。`.card:has(> .flag) > p` 只在卡片有直接子元素 `styles.flag` 时命中段落。`.card:has(> .flag)::before` 由观察规则输出，普通伪元素路径不能再输出一条无条件规则。多组 `:has()` 必须全部成立，组内任一分支命中即可。见[动态切换对照](../tests/browser/current-condition-check.mjs)。
   - **纯全局规则直通**：不含任何本地 `.class` 的顶层规则（如 `body { margin: 0 }`、`* { box-sizing: border-box }`、`:root { --brand: #000 }`）作为全局样式直接保留输出。
   - **[运行时选择器按原生权重竞争](PROPERTY-ORDER-DESIGN.md#native-selector-order)。** 同模块内，同等层叠条件、同属性的平局由作者后写者获胜。`>`、`+` 和 `:where()` 不增加权重。条件命中范围更小不会获得额外优先级。路径选择、纯全局规则顺序和属性策略各自独立。
   - **引用本地类的保留选择器参与模块排序。** `:where(.a) > .c` 保留原生结构并重写本地 mark，和 `.c` 同权竞争时按作者顺序决定胜者。详见[声明排序](PROPERTY-ORDER-DESIGN.md#global-before-local)。
   - **本地类优先**。同一模块内，纯全局规则先于本地原子规则输出。只有层叠需要比较输出顺序时，本地类才因此胜出。两类规则之间的源码先后不影响原子复用。详见[默认顺序与反例](PROPERTY-ORDER-DESIGN.md#global-before-local)。
3. **约定优于配置的 `@media` / `@supports` / `@container` / `@layer`**
   - 零配置开箱即用：编译器内置确定性默认顺序，无需在宿主配置中预先登记媒体查询或层名称。
   - 未配置时，同模块、同层的普通声明、`@media`、`@supports`、`@container` 和嵌套条件之间的平局按书写顺序裁决，作用域接近度由浏览器判断。同槽沿用简单断点先、复杂查询后的[条件排序](PROPERTY-ORDER-DESIGN.md#responsive-condition-order)。最终排序后，相邻原子共享相同的查询包装前缀，不改变任何声明的位置。
   - `GssCompilerConfig` 中的 `layers` 与 `conditions` 仅在用户有特定顺序偏好时提供可选覆盖。
   - 每个匿名 `@layer { … }` 都有独立的编译器内部名称，层内按通常方式原子化和导出，最终 CSS 保留匿名块。详见[层与作用域的复用边界](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)。
   - `@import` 保留为浏览器导入，按逻辑模块 ID 和模块内声明顺序排列。字符串及 `url()` 写法都参与宿主 URL 绑定。导入前声明的层顺序必须保留，详见[样式表头部](PROPERTY-ORDER-DESIGN.md#stylesheet-header)。
4. **Zero-Runtime 构建期静态字符串替换**
   - 构建期直接将静态作用域路径（`styles.card.title`、`styles['card-header']`、局部 `const` 静态别名及静态三元分支）原地折叠为最终类名字符串字面量。
   - 局部不可变别名可连续传递。例如 `const card = styles.card; const copy = card;` 后，`copy.title` 与 `styles.card.title` 选择同一路径。别名按词法绑定解析，跨组件传递的值仍是普通字符串。样式路径只读，赋值、自增和删除均报 `GSS2002`。
   - 生产构建消除 `.gss` 的运行时嵌套 JS 对象（0 字节 JS 运行时开销）。
   - 未知静态路径替换为空字符串 `""` 并发出非阻断终端 Warning（`GSS2001`）；动态变量下标（`styles[dynamicKey]`）报编译期 Error（`GSS2002`）。

<a id="asset-dependencies"></a>

### 按用途发现和绑定资源

`discoverStylesheetAssets({ id, source })` 返回 `{ dependencies, diagnostics }`。`dependencies` 和 `StyleModuleArtifact.dependencies` 都按 `(kind, url)` 去重。`url` 是 CSS 转义解码后的地址，保留查询串和片段。用途由语法位置决定，与扩展名无关。

- `@import "theme.css"` 和 `@import url(theme.css)` 共享一条 `{ kind: 'import', url: 'theme.css' }`。每条导入仍保留各自的位置、层和条件。
- 声明中的 `url(theme.css)` 单独产生 `{ kind: 'asset', url: 'theme.css' }`。字体、关键帧和 `image-set()` 中的静态资源也归入这一类。

宿主将需要绑定的依赖补上 `identity`，通过 `replaceStylesheet` 的 `assetReferences` 传回。旧字段 `urls` 已移除。缺少或未知的 `kind`、未发现的组合、空身份或同一组合绑定多个身份均报 `GSS1501`，保留上一版。未绑定的引用保留原地址。`finalize` 仍只向 `resolveAssetUrl` 传递身份，两种用途需要不同输出地址时，宿主应分配不同身份。编译器只发现当前样式表的直接依赖。

外部 CSS 的二级 `@import` 与静态资产由宿主处理，不进入 GSS 原子化：

- **Vite**：对 `kind: 'import'` 的本地外部 CSS 递归发现并改写静态 `@import`、`url()` 与 `image-set()`，保留原生 `@import` 链、条件与层序，开发态递归监听并保持失败回退（LKG）；不对其运行用户 PostCSS / Lightning CSS 预处理器或裸包名解析。循环 `@import` 与外部 CSS 导入 `.gss` 明确报错拒绝。
- **webpack / Rspack / Rsbuild**：沿用宿主原生 CSS 管线跟随外部 CSS 的二级 `@import` 与资源，并将位于本地 `@import` 之前的 `@layer ...;` 头声明通过内容寻址虚拟导入置前，避免宿主把被导入样式排在聚合表前导致层序反转。

<a id="property-registration"></a>

### 注册属性：按名字管理，组件按需赋值

`@property` 定义的是项目级变量的类型、继承方式和初始值，不属于某个组件。编译器在同一会话的 `.gss` 模块中检查注册名，按 CSS 标识符解码并区分大小写。不同名字可以分散在不同文件，不需要约定一个全局变量文件。

- 进入资源规划的同名顶层无条件注册沿用资源身份检查：相同的共享一份输出，不兼容的报 `GSS1301`。原样保留的注册（如转义名称 `--\74 one`）不参与这项去重，但检查跨文件条件注册时仍按解码后的 `--tone` 比较。
- **只要一个名字有条件注册，它的所有注册（包括无条件的基础定义）就必须写在同一个模块。** 条件相同、互斥，或两个文件各自带有相同的基础定义，都不能例外。`@layer` 本身不是条件，层内的条件仍参与检查。模块内排序见[条件资源](PROPERTY-ORDER-DESIGN.md#responsive-condition-order)。
- 违反条件注册的单模块约束时，`GSS1301` 指出两个模块和冲突的名字。编译器拒绝本次替换，保留上次成功的快照。检查不涵盖编译会话外的普通 CSS 或 JavaScript 注册。

例如，宽屏下卡片的 `opacity` 要从 `0.2` 变为 `0.8`，按钮仍用 `0.2`。在应用入口用 `import './Theme.gss'` 引入注册，再给卡片**赋值**。若改用 `@media` 重新注册，所有使用该初始值的元素都会受影响。

```css
/* Theme.gss */
@property --opacity { syntax: "<number>"; inherits: false; initial-value: 0.2; }

/* Card.gss */
.card { opacity: var(--opacity); }
@media (min-width: 600px) { .card { --opacity: 0.8; } }

/* Button.gss */
.button { opacity: var(--opacity); }
```

如果确实要让全项目的初始值随视口变化，把基础和条件注册都写进 `Theme.gss`。其他文件仍可自由赋值和读取 `var(--opacity)`。

<a id="keyframes-ownership"></a>

### 动画：一个名字，一个定义文件，任意文件引用

同一编译会话中，**同名 `@keyframes` 的全部定义必须在一个 `.gss` 文件里**。跨文件重复定义会报 `GSS1301`，即使内容完全相同、条件互斥或位于不同的 `@layer`。诊断指出动画名和两个模块，定位到本次提交的定义。失败的替换保留上次成功的快照；移除旧定义后，其他文件可以接手这个名字。

这是对旧行为的破坏性变更。过去加载一个懒加载组件就可能改变首屏组件的同名动画。即使两份源码逐字相同，`url(./icon.svg)` 在两个目录也可能指向不同的图片。GSS 不按路径或加载顺序选赢家，也不改写动画名。

迁移时，效果不同可分别命名为 `card-fade` 和 `toast-fade`。如果只差终值，在入口用 `import './Motion.gss'` 加载一份定义，由各组件传入变量：

```css
/* Motion.gss */
@keyframes fade { from { opacity: 0; } to { opacity: var(--end); } }

/* Card.gss */
.card { --end: 0.2; animation: fade 1s both; }

/* Toast.gss */
.toast { --end: 0.8; animation: fade 1s both; }
```

文件名和目录不限。`animation`、`animation-name` 和变量引用不要求在当前文件或会话中找到定义，也不会自动加载定义文件。普通 CSS 和 JavaScript 仍可按原名引用已加载的动画；会话外的定义不在检查范围内。名称比较、同文件注册和原子复用见[动画名规则](ARCHITECTURE-DIRECTION.md#authored-animation-names)。

<a id="font-family-ownership"></a>

### 字体：一个家族，一个定义文件，任意文件引用

同一编译会话中，**同一字体家族的全部 `@font-face` 必须写在一个 `.gss` 文件里**。字重、字体样式、字符范围、条件或层不同也不能拆开，内容和资产完全相同也不能跨文件重复。不同家族可以各自选文件，不要求固定目录。

这是对旧行为的破坏性变更。过去，懒加载组件重复声明一条字体规则，就可能改变另一条字符范围与它重叠的规则的优先级，导致首屏文字换字体甚至被截断。现在跨文件冲突会报 `GSS1301`，指出家族名、两个文件和本次定义的位置。失败的替换保留上次成功的样式与资产。删除旧定义后，其他文件可以接手。

迁移时，把同一家族的定义移到一起，按新位置调整相对 URL。首屏用到的字体，在入口用 `import './Typography.gss'` 引入：

```css
/* Typography.gss */
@font-face { font-family: Brand; font-weight: 400; src: url(./regular.woff2); }
@font-face { font-family: Brand; font-weight: 700; src: url(./bold.woff2); }

/* Card.gss */
.card { font-family: Brand, sans-serif; }

/* Toast.gss */
.toast { font: 700 1rem Brand, sans-serif; }
```

集中声明不等于立即下载所有字重。浏览器按实际用到的字重、字符等选择字体文件。`font-family` 和 `font` 引用不会自动引入定义文件，也不要求会话内有对应定义。系统字体、普通 CSS 和 JavaScript 注册的字体仍可使用。

**字体名首尾不能有普通空格（U+0020）。** 在 `.gss` 中，`" Brand"`、`"Brand "` 和 `Brand\20` 都会报 `GSS1003`。请同时修正定义和引用。GSS 不会自动去掉空格，否则可能选中另一个家族。`"Courier New"`、`Gill Sans` 和逗号两侧的排版空格不受影响。

`Brand`、`"BRAND"` 和 `Br\61 nd` 是同一家族。字符范围重叠时，保留同文件内顶层与条件定义的书写顺序。见[字体名检查与字体顺序](ARCHITECTURE-DIRECTION.md#font-face-order)。

---

## 二、 单向五阶段编译器流水线

`@gss-l/compiler` 是框架与构建工具无关的纯内存单向编译流水线：

1. **Parse（单次无损解析）**：展开 CSS Nesting 并一次性解析选择器、声明回退组与全局资源（`@keyframes`、`@font-face`、`@property`），产出不可变 `StylesheetIR`。
2. **Bind（路径与模板绑定）**：区分纯全局规则与作用域规则，提取 Ownership 路径，并为带 DOM 条件、结构边或裸标签后代的规则构造参数化选择器模板。
3. **Order（属性分组与输出位置）** 结合剪枝前的绑定、语义强度、属性写入和源码位置，先安全合并，再从 `(atomRank, orderSlot) = (1, 1)` 分级。纯全局规则不参与该分配。
4. **Optimize（等价优化）**：执行同路径确定性覆盖剪枝与安全静态盒属性展开。[可能互相覆盖的声明](PROPERTY-ORDER-DESIGN.md#possible-writes)参与排序，只有确定的写入才可用于剪枝。
5. **Emit & Session（规范身份、短名分配与快照）**：以唯一结构化规范身份分配确定性类名（生产模式 9 字符 `g` + 48-bit SHA-256 `base64url`，开发模式 `g-<prop>-<val>-<digest>`），汇总输出全局去重 CSS、SourceMap v3 与 Manifest。

**模块内排序与跨模块复用**。同级条件顺序能保序时复用该级，反向或同条件竞争才升一级。模块独立规划，聚合时复用完整身份相同的原子。同模块同层的同名动画和注册属性沿用[三类查询的保序规则](PROPERTY-ORDER-DESIGN.md#responsive-condition-order)，只调整同种资源的输出位置，保留资源身份。算法、反例和显式配置的未决边界见[模块内分级设计](PROPERTY-ORDER-DESIGN.md#rank-plan)。

[层序在编译时确定](PROPERTY-ORDER-DESIGN.md#static-layer-order)，条件内首次声明的层也参与登记。同层内没有其他保序约束时，[跨规则的 `all`](PROPERTY-ORDER-DESIGN.md#cross-rule-all) 默认先于具体属性输出，同一规则内的重置保留声明顺序。

跨文件共享必须保留实际输出的选择器权重。单节点选择器中 `.g` 与 `.g.g` 的声明即使相同，也需要不同的原子身份。不同组件生成相同权重、相同条件的等价规则时仍可共享。详见[权重与复用反例](PROPERTY-ORDER-DESIGN.md#atomic-class-weight)。
