# 属性展开、原子排序与复用：设计结论

> 状态：2026-10-27 讨论形成的目标设计；同规则 longhand 有界准入、受限静态 margin／padding／inset／scroll-margin／scroll-padding 的物理及逻辑轴展开、同属性 rank／输出位置分离已有实现；完整展开与更宽复用仍未完成。当前实现与验证以 [STATUS.md](STATUS.md) 和 [NEXT-STAGE.md](NEXT-STAGE.md) 为准；本文不宣称现有代码已具备全部下述行为。

> 当前以 [#80 的选择器顺序](#native-selector-order)为准。早期设计中的语义高度、结构细化优先级和关系等级已取消。不同属性的逻辑先、物理后策略继续适用。

## 目标

GSS 将样式编译为可复用的 atom class，并允许同一模块的多个 scope 在同一元素上组合。属性处理需要区分三类问题：

1. **复合属性与其子属性**：先在可以安全处理的范围内展开 shorthand，并处理同一规则中声明的覆盖。
2. **同一属性的不同 atom**：通过 rank 表达同模块 scope 组合时的相对优先级。
3. **不同属性的潜在重叠**：按固定属性顺序输出；由浏览器根据实际书写模式和 CSS 层叠决定最终结果。

这三类问题不应混成同一个跨属性 rank 规则。浏览器仍负责原生 `!important`、specificity、layer、条件及运行时方向映射；本文中的简化示例均假设其他原生强度和上下文相同。

[SVG 几何属性](https://www.w3.org/TR/SVG2/geometry.html) `x/y`、`cx/cy`、`r`、`rx/ry` 以及[路径数据 `d`](https://www.w3.org/TR/SVG2/paths.html#TheDProperty) 各自只写自身。`rx` 或 `ry` 的 `auto` 可在绘制时取另一半径，但这不是简写重置；保留两条声明，不在编译时计算圆角或路径。

自定义属性名区分大小写。`--t\6fne` 和 `--tone` 写同一个变量，`--Tone` 则写另一个。对已准入的原子输出，前两种拼写必须在同一个变量上竞争：`.card{--tone:.25;--t\6fne:.75;opacity:var(--tone)}` 的透明度是 `0.75`，反序是 `0.25`。只在比较已识别的 `--` 自定义属性标识符时解码；不重写作者的声明名、`var()` 引用或宿主兼容输入。普通属性仍只折叠 ASCII 大小写（如 `COLOR` 与 `color`）；下述 `opacity` 特例不是通用解码规则。

样式声明的前两个连字符也可以转义。`.card{--tone:.2;\--Tone:.4;opacity:var(--Tone,.8)}` 写入两个变量，挂 `styles.card` 后透明度应为 `0.4`，不是回退值 `0.8`。`-\-Tone` 和 `\2d -Tone` 也表示 `--Tone`。解析器确认冒号前是一个完整标识符，再为值处理、兼容转换和 CSS 输出保留其大小写；各输出路径不自行猜测名字。准入与重复检查仍使用原来的键：普通平层转义版仍 preserved，同文件的 `.note{width:40px;inline-size:80px}` 仍为 `80px`；深路径仍随完整 ownership 引用输出。`@keyframes` 步内也写真实变量名，但动画注册另有[同名资源的冲突与去重规则](ARCHITECTURE-DIRECTION.md#keyframe-custom-property-writes)。

变量写入相同不改变模块准入。含 `.unused{--t\6fne:.75}.note{width:40px;inline-size:80px}` 时，只挂 `.note`：宿主把转义名序列化为 `--tone` 而触发整模块 preserved 时，宽度仍是 `80px`；没有兼容转换时，既有 atomic 顺序仍给出 `40px`。同样，不用解码后的名字新增或豁免重复声明（`GSS1204`）和可同时命中的条件冲突（`GSS1205`）。

[本地类标记](ARCHITECTURE.md#class-mark)只表达模块内的类身份。路径专属声明仍通过 atom 选择。对 `.card h1` 和 `.panel h1`，无条件单节点锚点的后代规则可以按声明身份聚合，保留各自的选择器。后代选择器、列表有效性保护、权重、层、条件、rank、排序槽和写入必须一致。manifest 的 `selector` 包含全部分支，`className` 取模块顺序中的首个锚点，`origins` 保留各个来源。

对于 `:is(.flag)`、`:not(.flag)` 等包含本地类的状态，atom 身份还包含渲染 selector 时实际引用的 scope marker，按首次引用顺序记录。两个模块各自声明的 `.flag` 绑定不同；即使函数源码和声明值相同，也必须分开生成。目标路径本身不额外参与这项判断。同一模块引用相同 marker 时仍按原有条件复用，纯全局条件和不引用本地 marker 的状态沿用原身份。

无层声明在编译器中使用 `null`，具名层使用完整层名。内部规范身份中，普通无层 atom 编码为 `layer_unlayered`，真正名为 `unlayered` 的层编码为 `named-layer_unlayered`；输出名称使用下述分模式短名。层内筛选、CSS wrapper 和资源归属都应根据实际层判断，普通与 important 的跨层覆盖交给浏览器。

### 逻辑单侧边框：识别写入不等于切换整模块输出

[四个逻辑单侧边框简写](https://www.w3.org/TR/css-logical-1/#border-shorthands) `border-{inline,block}-{start,end}` 各写本逻辑侧的 width、style、color，不重置 `border-image`。同节点外部条件可以用这些写入参与原有排序：`.box:global(.active) { border-inline-start: var(--edge) }` 保留整条简写；`styles.box` 与字面类 `active` 必须在同一节点。哪条物理边被画出由浏览器决定。这里不新增简写值拆分，也不把外部后代或原先未获准的选择器组合一并放开。

本地声明仍走升级前的模块回退路径。例如同一个 `Card.gss`：

```css
.badge { border-inline-start: 3px solid red; }
.note  { width: 40px; inline-size: 80px; }
```

页面只渲染 `<div className={styles.note} />`。默认保留整个文件的源码顺序，横排宽度仍是 **80px**。删去 `.badge` 规则后，不再需要回退：按既有原子顺序先 `inline-size` 后 `width`，宽度是 **40px**。输出方式由文件决定，不取决于是否渲染 `.badge`；只保留边框声明不能保护 `.note`。深路径已有的有序 ownership 回退、严格模式、`GSS1206` 和失败更新保留上版的边界不变。`property-effect-not-registered` 在这里指未登记用于**本地原子化**，不是说该 CSS 属性或它的写入未知。

### `order`：只放开单层本地类上的同节点外部条件

`.row:global(.active) { order: -1 }` 只导出 `styles.row`。两个 flex 子元素 A、B 中，给 B 同时挂 `styles.row` 和字面类 `active`，浏览器把 B 排到 A 前；移除 `active` 后恢复为 A、B。DOM 顺序始终是 A、B；只把 `active` 挂到父元素也不生效。[`order`](https://drafts.csswg.org/css-display-4/#propdef-order) 只写自身，不重置 `flex`，GSS 不改 DOM 或求值 `var()`。

本地 `.row { order: -1 }` 仍走原有回退：即使不挂 `.row`，同文件的 `.note { width: 40px; inline-size: 80px }` 也仍按源码顺序得到 80px。此准入不适用于深路径 `.outer .row:global(.active)` 或外部后代 `.row :global(.active)`，也不放宽严格模式或兼容转换的限制。

### 转义的 `opacity`：只识别单层同节点外部条件上的写入

`.card:global(.active){opac\69ty:.4}` 等价于原生 `.card.active{opacity:.4}`。只导出 `styles.card`；给该元素添加、移除字面类 `active`，透明度为 `1 → 0.4 → 1`。只给父元素加 `active` 不命中。编译器确认整个属性名是解码后按 ASCII 折叠等于 `opacity` 的一个 CSS 标识符，再按 `opacity` 与字面声明竞争。宿主仍收到原拼写；若只将它序列化为一条 `opacity`，不算换属性。各候选的顺序、优先级和来源保留，`var()` 仍由浏览器求值。

这个准入不适用于外部后代、深路径、其他转义属性或普通本地规则。同文件 `.unused{opac\69ty:.4}.note{width:40px;inline-size:80px}` 只挂 `styles.note` 时仍是 preserved／`80px`；若作者改用字面 `opacity`，才是既有的 atomic／`40px`。真正改变属性或优先级的兼容转换仍经原检查。

<a id="native-selector-order"></a>

## 运行时选择器的原生顺序

[决定 #80](https://github.com/Gogo-Bytes/GSS-l/issues/80) 取代 ADR-0013。路径先确定声明资格，生成的选择器保留原生权重，浏览器判断实际匹配、层、重要性和权重。对同一模块、相同属性、同等层叠条件的竞争，按源码中规则和声明的位置保序。条件包含关系不改变排序。下表假设两条规则同时命中。

| 先写红色 | 后写蓝色 | 结果 | 交换源码后 |
| --- | --- | --- | --- |
| `.b + .c` | `.b ~ .c` | 蓝 | 红 |
| `.b > .c` | `.b .c` | 蓝 | 红 |
| `.c:where(.on)` | `.c` | 蓝 | 红 |
| `.c.on` | `.c` | 红 | 红 |

只命中一条时只应用那条。无条件前缀仍参与路径组合并保留权重。只有等价匹配才能按写入效果剪枝。安全合并后按必要顺序分配 rank 和输出槽，不允许共享原子改变胜者。纯全局默认顺序、跨属性优先级、显式条件配置及跨模块组合边界不变。

<a id="global-before-local"></a>

## 纯全局规则与本地原子的默认顺序

[引用本地类的保留选择器](https://github.com/Gogo-Bytes/GSS-l/issues/79)与本地原子在同一模块内按声明效果、层、条件和重要性参与分级。保留原生结构只决定选择器如何渲染。同权平局按作者顺序处理。`.c{color:blue} :where(.a) > .c{color:red}` 在直接子节点上为红，交换源码后为蓝。若两条相同的本地声明之间有竞争的保留声明，不允许跨过它合并。保留声明仍计入 `preservedRules`，不为它创建额外的 DOM 类名。

同一份 `.gss` 中，GSS 先输出纯全局规则，再输出本地原子规则。浏览器仍按层叠规则判断胜负。当其他因素都相同、需要比较输出顺序时，本地原子胜出。两组之间不保留作者的交错顺序，这让全局规则可以提供默认样式，同时保留本地声明的复用机会。

```css
.a { color: red }
[data-x] { color: blue }
.b { color: red }
```

两个带 `data-x` 的元素分别使用 `styles.a` 和 `styles.b`，在 GSS 中都显示红色。直接使用原生 CSS 和原类名时，前者蓝色、后者红色。只带 `data-x` 的元素在两种情况下都显示蓝色。

[快照输出](../compiler/src/application/finalize-snapshot.ts)按规则分组。上例只生成一个红色原子。移动或移除中间的全局规则不会为本地声明增加 `atomRank` 或 `orderSlot`，也不会改变原子类名。本地原子之间的排序仍用原有规则。

这条约定只在比较输出顺序时起作用。`[data-x][data-y]` 的权重高于单个本地类，`[data-x] { color: blue !important }` 也能覆盖普通红色声明。不同层的优先级和 `@scope` 的作用域接近度仍由浏览器处理。`.a[data-x]` 含本地类，属于带属性条件的本地规则。外部样式表的加载顺序和跨模块类名组合不在此约定内。

回归见[编译器的类名与复用检查](../compiler/test/v2-zero-blocking-contract.test.ts)和[浏览器的原生与 GSS 颜色对照](../tests/browser/current-condition-check.mjs)。

<a id="stylesheet-header"></a>

## 样式表头部和层的首次声明

`@namespace` 的跨模块隔离尚未定义，按 [CSS 编译边界](ARCHITECTURE.md#css-admission) 在聚合前报 `GSS1002`。

`@import` 在普通样式、资源定义和层块之前输出。语句型 at-rule 单独输出时要补回分号，否则后面的规则可能被浏览器当作参数的一部分丢弃。保留导入的条件和原顺序。聚合多个文件时按逻辑模块 ID 排列各文件的导入。字符串和 `url()` 只绑定首个地址，导入的 CSS 内部类名不生成 `styles` 导出。外部 CSS 内部的二级 `@import` 与静态资产由宿主按[资源绑定契约](ARCHITECTURE.md#asset-dependencies)处理，边界见[当前边界](STATUS.md#css-coverage)。

```css
@layer cards, theme;
@import "./theme.css" layer(theme);
@layer cards { .card { color: blue } }
```

若 `theme.css` 里有 `[data-x] { color: red }`，带 `styles.card` 和 `data-x` 的元素显示红色。把导入移到第一行会先注册 `theme`，使蓝色胜出。因此在首个导入前输出显式配置的层顺序，并在各次导入前保留此前的层顺序声明。见[地址绑定](../compiler/test/stylesheet-assets.test.ts)和[浏览器对照](../tests/browser/current-condition-check.mjs)。

具名层按 CSS 标识符识别，支持 `@layer 组件`。转义后的点号是层名的一部分，`a\.b` 与嵌套层 `a.b` 的原子不能合并。转义的井号也不能被误认为匿名层的内部名称。已知 at-rule 名按完整词法单元解码，例如 `@m\65 dia` 与 `@media` 进入同一处理流程，字符串内容和原始源码位置保持不变。

<a id="static-layer-order"></a>

## 条件中的静态层序

GSS 在编译时确定层序。显式 `config.layers` 优先，其余层按首次声明登记。例如只配置 `base`，源码依次声明 `x`、`y`，层序仍为 `base, x, y`，即使 `y` 中的字体先于 `x` 中的普通规则输出。媒体条件中的首次声明也会占据层序中的位置。这样跨模块聚合时各层的相对优先级保持稳定，视口变化只影响条件内的样式是否生效。

```css
@media (max-width: 600px) { @layer b { .card { padding: 2px } } }
@layer a { .card { color: red } }
@layer b { .card { color: blue } }
```

未配置时，GSS 登记顺序为 `b, a`。500px 和 1280px 下文字均为红色，只有 500px 下有 2px 内边距。原生 CSS 在 1280px 下首次遇到的有效层为 `a`，文字呈蓝色。若希望两种宽度下都显示蓝色，可以在文件开头写 `@layer a, b;`，或配置 `layers: ['a', 'b']`。

<a id="cross-rule-all"></a>

## 跨规则的 `all` 重置

同模块、同层、同条件、同强度的本地声明在没有其他保序约束时，跨规则的 `all` 默认排在具体属性之前。这样具体样式可以覆盖通用重置，无需因独立重置规则的源码位置增加排序槽位。同一规则内的重置序列仍按源码顺序处理。

假设 `base` 层先将 `.card` 设为红色，后面的 `theme` 层分别采用以下写法。每行是独立样例。

| `theme` 层的规则 | GSS | 原生 CSS |
| --- | --- | --- |
| `.card { color: blue } .card { all: revert-layer }` | 蓝色 | 红色 |
| `.card { color: blue; all: revert-layer }` | 红色 | 红色 |
| `.card { color: blue } .card { color: revert-layer }` | 红色 | 红色 |

需要整组回退时，将重置写在同一规则的末尾。只需回退颜色时，可以直接使用 `color: revert-layer`。静态层序和重置的[浏览器回归](../tests/browser/current-condition-check.mjs)分别核对 GSS 预期与原生结果。

<a id="layer-and-scope-identity"></a>

## 匿名层和原生作用域的复用边界

匿名层按逻辑模块 ID 和模块内匿名块序号生成内部名称，连同父层路径参与声明及资源去重。写入相同的两个匿名层也必须分开，输出 CSS 中不暴露内部名称。具名层可以重复打开，匿名层只能整体输出一次。编译器先按既有配置和首次声明顺序确定层级，再将同一匿名层下的原子、全局样式、子层和资源一起输出。绑定 URL 的关键帧也要保留所属层的身份。

例如下面的元素同时挂载 `styles.card` 和 `styles.active` 时，背景应为蓝色。

```css
@layer {
  .card { background-color: red !important }
  .active { background-color: blue !important }
}
@layer { .card { background-color: green !important } }
```

第一层内后写的蓝色胜出。拆开第一层会让红色因重要声明的层顺序反转而胜出，合并两层则会让绿色胜出。这两个结果都违反作者给出的层边界。

`@scope` 的根和 `to` 边界使用已有选择器解析和本地标记机制。条件排序保留原查询文本，生成的短类名不参与排序。含本地标记的条件将逻辑模块 ID 纳入身份，避免两个文件的 `@scope (.panel)` 被合并到同一文件的标记上。纯标签根 `@scope (section)` 仍可跨模块共享。引号中的文本不生成标记，`:global(.ext)` 保留外部类名。作用域匹配交给浏览器，内部类沿用自己的导出路径。

[同模块作用域竞争](https://github.com/Gogo-Bytes/GSS-l/issues/84)保留样式声明的书写顺序。若 `@scope (section)` 和 `@scope (.panel)` 都以同一个 `section.panel` 为根，内部同权的 `.card` 由后写者胜出。若根距离不同，由浏览器判断接近度。分级时允许不同作用域竞争，剪枝、命名和渲染仍区分完整的根和边界。资源排序单独处理。

按照 [CSS Nesting §3.3.1](https://drafts.csswg.org/css-nesting/) 展开嵌套的作用域时，起点中的 `&` 指向最近的父样式规则。`to` 边界与作用域内部的 `&` 留给浏览器按作用域根解释。当前 `postcss-nesting` 会保留嵌套的 `@scope`，编译器复用它依赖的 `@csstools/selector-resolve-nested` 解析起点。

[CSS Cascade §3.5.6](https://drafts.csswg.org/css-cascade-6/) 规定作用域内直接声明的权重为零。编译器将每一段连续声明放到 `:where(:scope)` 中，保留其原始位置和声明映射。例如 `@scope (.panel) { :scope { color: blue } color: red }` 仍显示蓝色，最后的直接声明权重更低。

作用域内再嵌套 `@media`、`@supports`、`@container`、`@layer` 或 `@starting-style` 时，直接声明仍指向作用域根。编译器在原分组内应用相同的零权重处理。新一层 `@scope` 独立处理自己的根，普通样式规则、关键帧和 `@property` 描述符保留各自的上下文。没有作用域或父样式规则的 `@media all { color: red }` 仍报 `GSS1001`。

例如 `@scope (.panel) { @media all { padding: 3px } }` 等价于在媒体条件内写 `:where(:scope) { padding: 3px }`。Firefox 146 和 WebKit 26 能直接应用前一种写法，Chromium 145 忽略其中的直接声明。浏览器回归以显式写法和独立预期核对条件命中、失效与权重。现用的 `postcss-nesting` 13.0.2 与另测的 14.0.3 都原样保留这段输入，因此复用现有作用域处理，无需升级依赖。

回归见[编译器契约](../compiler/test/v2-zero-blocking-contract.test.ts)、[源码映射](../compiler/test/css-source-map.test.ts)和[原生样式对照](../tests/browser/current-condition-check.mjs)。

<a id="responsive-condition-order"></a>

## V2 响应式条件排序

[统一条件分级 #85](https://github.com/Gogo-Bytes/GSS-l/issues/85) 把未配置的 `@media`、`@supports`、`@container` 视为样式声明的过滤条件。普通声明、不同类型查询及嵌套查询在同模块、同层、同一固定条件组内参与[分级](#rank-plan)。可能同时生效且其他强度相同的写入按作者顺序决定胜者。只在同一输出槽内比较完整条件链。不同的容器查询可能选择不同祖先，不能用视口宽度的互斥判定排除它们。

例如 `@supports (display:grid){.a{color:red}} .b{color:blue} @supports (display:grid){.c{color:red}}` 在条件成立时，a 与 b 组合显示蓝色，b 与 c 组合显示红色。两份红色不能共享一个原子。中间改为 `opacity` 时允许共享。

[同名资源 #86](https://github.com/Gogo-Bytes/GSS-l/issues/86) 也按上述规则处理未配置的三种查询。例如先在 `@supports (display:grid)` 中定义透明度为 0.2 的动画和初值为 0.2 的注册属性，再无条件定义同名资源为 0.8，两者均取 0.8。交换顺序后，条件成立时取 0.2，失效时仍取 0.8。编译器保留完整包装，浏览器判断资源是否生效。资源的 `@scope` 和 `@starting-style` 仍按原条件隔离。显式配置的查询沿用原有资源分组，媒体查询区分登记项，功能和容器查询保留各自的完整条件。

**最终查询块合并**在全局原子去重、层和输出槽排定后执行。原子和保留选择器的样式规则按实际输出顺序共享相邻的外层包装，关闭不同的内层，再打开下一条需要的条件。完整条件身份与每条声明的来源保持独立。允许跨模块和跨槽共享连续包装，禁止跨越中间规则搬移原子。不同层和不同作用域绑定仍须区分。资源及原样保留的 @ 规则单独输出，不能跨过它们合并查询。比如 640px 下写 `margin-left`，900px 下写 `margin`，再在 640px 下写 `margin-right`，宽屏时必须保留三个块。相同条件连续出现时才可省去重复包装。

同一层嵌套、同一条件种类的查询依次按下列规则输出。

1. `conditions.media`、`conditions.supports` 或 `conditions.container` 显式登记的查询按配置顺序排在未登记查询之前。
2. 媒体和容器查询中，未登记的简单断点先排 `max-width` 和 `max-inline-size`（从大到小），再排 `min-width` 和 `min-inline-size`（从小到大）。简单断点为单个括号内的上述特征与非负数值，单位为 `px`、`em` 或 `rem`。排序时沿用每 `em` 或 `rem` 折算 16px 的约定，实际命中由浏览器决定。
3. 其余查询排在简单断点之后，便于用组合条件覆盖基础布局。复杂查询之间以及换算值相同的同组断点之间，按原查询文本的 UTF-16 码元顺序打破平局。嵌套条件链保持原有次序。

例如先写 1024px 蓝色，再写 1200px 横屏绿色，1280px 横屏下同权重时绿色胜出。调换两条媒体规则后蓝色胜出。1100px 下只有蓝色命中。加入其他文件的复杂查询不改变结果。简单断点和复杂查询先分组再比较，避免逐对切换数值和字典序形成循环。见[比较器对照](../compiler/test/rule-order-planner.test.ts)、[反向注册测试](../compiler/test/v2-zero-blocking-contract.test.ts)和[浏览器对照](../tests/browser/current-condition-check.mjs)。

<a id="atomic-class-weight"></a>

## V2 跨文件复用与选择器权重

两个独立组件分别使用以下样式，按钮只挂第二个模块的 `styles.button`。

```css
/* Card.gss */
.card .title { color: red }
.card .title:hover { color: orange }

/* Button.gss */
.button { color: red }
button.button { color: blue }
```

按钮应始终为蓝色。卡片标题的红色规则在此例中生成 `.g.g`，按钮的红色规则生成 `.g`。若先加入的标题替按钮保留了双倍权重，红色就会压过 `button.button`。仅在汇总时分开两条规则也无法解决问题，因为相同类名会让两条规则同时匹配。

单个 DOM 节点承担多个路径段的选择器权重时，按绑定结果中的 `classWeight` 记录类名重复次数。普通单次类名沿用原身份。分配类名和汇总去重使用同一套纯原子身份字段，避免因文件加入顺序改变胜者。相同权重的等价深路径仍可跨文件共享，无需仅为路径深度绑定模块名。回归见[开发与生产模式下的共享对照](../compiler/test/v2-real-world-stress.test.ts)和[原生浏览器对照](../tests/browser/current-condition-check.mjs)。

权重由写出声明的选择器决定。即使删除上例的 `:hover`，`.card .title` 仍输出两重类名。反过来，`.title` 上的通用声明应用到 `styles.card.title` 时只承担一重权重。增加无关的状态规则、切换编译路径或交换模块注册顺序，都不应改变这两个结果。

展开前导 `:is()` 时，只有列表各项均为本地类和合法连接符组成的路径，才拆成多个分支。比如 `:is(.a, .b.c) { color: red } .a { color: blue }`，仅挂 `styles.a` 也应显示红色。解析器用现有的 `@csstools/selector-specificity` 计算各分支与列表最大类权重的差。绑定和剪枝计入差值，输出时重复已有类名，无需额外的作用域或 DOM 条件。由 CSS 嵌套产生的同形列表遵守相同规则。含无效路径的列表交给浏览器处理，避免让一项无效分支改变其余分支的权重。

本地类所在复合选择器中的无前缀 `*` 不增加条件。`*.a { color: red } .a { color: blue }` 显示蓝色，换成 `div.a` 后匹配的 div 显示红色。独占一个节点的 `*`、带命名空间的通配符和函数内部的 `*` 不参与这项简化。

## 开发／生产命名（2026-11-14 owner 决定）

下述短名策略只用于 GSS 生成的 class；[`@keyframes` 及其引用保留作者名](ARCHITECTURE-DIRECTION.md#authored-animation-names)。

负责人调整 [#40](https://github.com/Gogo-Bytes/GSS-l/issues/40) 的目标：生产环境默认采用 hash 短名称，以空间优化为目标，不在名称中保留可读语义或模块定位信息。开发环境采用负责人随后确认的“属性和值 + 短区分码”形式，例如 `g-color-red-k3p`（仅示意，不代表摘要长度）。可读部分表达声明，不承担身份唯一性或来源定位；复杂值的标签裁剪与编码由命名实现处理。这不引入 Tailwind 作者语法、预设样式体系或依赖。业务源码继续使用现有 scope 引用。

名称不再承担样式来源定位。优先复用已有 CSS source map 和 manifest origins：前者表示一个稳定主来源，后者记录共享 atom 的全部来源；具体开发查询入口尚未决定，不预设 DevTools 插件或新增公开接口。生产 class 不为调试增加字符或要求随运行产物携带来源表；现有 source map 交付仍服从宿主设置，不因短名方向擅自改变。

短名只是语义身份的输出表示，不能删掉决定复用与竞争的 layer、condition、state、importance、rank/orderSlot 或必要关系绑定。相同声明在不同竞争位置可能需要不同身份，不能仅 hash `property:value`。碰撞不能静默合并样式；名称分配必须保持相同输入下的确定性和 SSR／客户端一致，不依赖模块遍历顺序、绝对机器路径或随机值。负责人已批准固定 48-bit 摘要、base64url 和单字母前缀，碰撞明确失败；实现采用 SHA-256 前六字节，不引入 hash 依赖或速度承诺。现有宿主先发布局部编译导出，再进行全图重放，因此不宜在发现碰撞后临时改名：这会使已生成的 JS 与最终 CSS 不一致。建议检测到不同完整身份使用同一短名时拒绝本次发布，并沿用既有失败保留行为，而非依赖遍历顺序追加编号；负责人已确认这项失败兜底；随后授权调研业界更短、利于压缩的分配与碰撞方案，自动重命名仍不是已批准实现。

当前实现由 `NameAllocatorPort` 生成分模式名称。Vite 热更新同步替换样式快照并重新验证引用样式的源码模块。所有宿主和局部编译／全图重放需采用一致模式，负责人已确认宿主按自身开发／生产模式自动选择，插件不增加重复开关；Compiler 独立调用允许指定命名模式并默认开发。语义信息与来源定位信息分开，不把调试需求再次塞回名称。

不再以前置的普通 CSS／GSS 全面对照来决定是否接受此方向，也不恢复 #35 的耗时 profiling。实施验证仍须检查现有用例产物的前后体积及必要正确性回归；原始字符缩短不等于 gzip／Brotli 净收益。此阶段先记录方向和源码核查，未实施命名变化；随后授权的命名专项调研见下，不扩展为通用性能分析。

### 命名压缩与碰撞调研（2026-11-14）

**调研建议已获负责人同意，具体实现见下节。** 优先考虑固定 48-bit 摘要、base64url 编码，前置一个合法标识符字母，共 9 字符；保留全图碰撞检测与明确失败。不要为了压缩改 CSS 输出顺序，也不先引入全局频率命名。更短 hash 可以减少字节，但需要接受更高的偶发失败概率或新增全局分配阶段。调研时尚未选定 hash 算法；下述字节实验统一用 SHA-256 截断，只比较表示方式，不比较 hash 速度。实际实现见下节。

#### 业界一手实现

- **css-loader**：`defaultGetLocalIdent` 从资源路径／local name 生成截断 hash，支持算法、编码和长度设置。其 tier 循环是补足可用字符长度，并非检测不同身份的碰撞。`minimal-subset` 只有模板包含 `[local]` 时才可从摘要输入中省略 local name，以复用文件摘要部分；不能直接删掉 GSS 的 rank／条件来效仿。[固定源码](https://github.com/webpack/css-loader/blob/be04ec290ee57bafbc75f5936c1f6a2532681b49/src/utils.js#L279-L358) · [压缩选项说明](https://github.com/webpack/css-loader/blob/be04ec290ee57bafbc75f5936c1f6a2532681b49/README.md#hashstrategy)
- **webpack deterministic IDs**：先稳定排序全集，根据数量选取低填充率 ID 空间，再对占用的 ID 加 salt 重试，直到分配成功。它不是“有限位数 hash 永不碰撞”，而是有完整登记表和重试流程。[固定源码](https://github.com/webpack/webpack/blob/362e612f666e3747b0125e17d8889cfcf1e18f7d/lib/ids/IdHelpers.js#L438-L493)
- **esbuild CSS minification**：收集可达的局部／全局名称，按使用次数排序，将较短名称优先分配给高频符号，避开已占用名称；字符表按源码频率调整。这是全局短编号，不是内容 hash，也没有通过重排 CSS 声明获得收益。[分配过程](https://github.com/evanw/esbuild/blob/f6058f8364fe7ab91ca57a83e02577ed74c9cae4/internal/linker/linker.go#L451-L508) · [字符表与编号](https://github.com/evanw/esbuild/blob/f6058f8364fe7ab91ca57a83e02577ed74c9cae4/internal/ast/ast.go#L754-L831)
- **Emotion／styled-components**：前者的 `@emotion/hash` 是 32-bit MurmurHash2、base36 输出；后者该版本使用 djb2 式 hash，再转 alphabetic name。这说明短名已有实践，但这些 hash／编码函数本身没有完整身份碰撞检测，不能据此声称安全无碰撞或直接采用相同位宽。[Emotion](https://github.com/emotion-js/emotion/blob/b882bcba85132554992e4bd49e94c95939bbf810/packages/hash/src/index.ts) · [styled-components hash](https://github.com/styled-components/styled-components/blob/e2aa1c8f6e40b74ae164e7489f68067019d47772/packages/styled-components/src/utils/hash.ts) · [编码](https://github.com/styled-components/styled-components/blob/e2aa1c8f6e40b74ae164e7489f68067019d47772/packages/styled-components/src/utils/generateAlphabeticName.ts)

#### 短度与碰撞

以下为均匀独立摘要假设下至少一次碰撞的概率估算 `1 − exp(−n(n−1)/(2×2^b))`，不是实测故障率，也不适用于证明抵抗恶意输入。`n` 是同一名称空间内的不同完整身份数量，不是模块数；base64url 每字符最多承载 6 bits。固定前缀不增加熵。

| 有效位数 | 一个字母前缀后的名称总长 | 1 万身份 | 10 万身份 |
| --- | --- | --- | --- |
| 36 | 7 字符 | 0.0727% | 7.02% |
| 48 | 9 字符 | 0.0000178% | 0.00178% |
| 60 | 11 字符 | 0.00000000434% | 0.000000434% |
| 64 | 12 字符（最后一位非满 6 bits） | 0.000000000271% | 0.0000000271% |

检测必须比较短名对应的完整规范身份，并覆盖候选全图、同名的其他生成角色及已知外部保留名称；不能只检查单模块，也不能用另一个截断 hash 代替身份比较。失败不能污染已提交贡献。独立构建后混用产物不自动落入同一检测范围；不支持跨文件同节点覆盖，并不能豁免不同组件之间的名称碰撞。

| 碰撞策略 | 短名／稳定性 | GSS 接入代价 |
| --- | --- | --- |
| 固定长度 + 检测失败 | 相同身份独立确定，不因新增无关样式改名 | 最小；保留负责人已确认的失败契约 |
| 最短唯一摘要前缀，撞前缀则延长 | 小全集更短；新增身份可能延长已有名字 | 需在导出前掌握全集，或重放所有受影响 JS/CSS；SSR 两侧须共享分配结果／命名全集 |
| 稳定排序 + salt 重试 | 可在较小空间内分配无重复名称；结果依赖全集与占用情况 | 类似 webpack，需要统一分配表；不能由各 loader 独立决定 |
| 全局高频短编号 | 可做到比固定 hash 更短；源码变化可能导致大量重编号 | 不再是已决定的纯 hash 输出；需要新的全图链接与跨端一致性设计，未经批准不实施 |

#### 实际产物的隔离改名实验

在 `07241ea` 产品基线上重新构建既有 Task-board、Article 生产产物。提取其中生成的 atom／marker／keyframes 名称，分别为 137、132 个；只替换名字，不重排规则或声明。所有候选必须无碰撞、没有输入名称冲突，且逆向替换后每个文件与原文逐字节一致。该检查证明替换完整可逆，**不是浏览器语义验收**；候选未重算文件 contenthash 或 map，不可发布。

每个 CSS／JS／HTML 文件独立 gzip level 9 或 Brotli quality 11/text 后求和；不拼接不同请求作弊压缩，不计 source map、调试 JSON manifest、HTTP 头及服务端生成 HTML。Node 22.22.3、zlib 1.3.1-e00f703、Brotli 1.1.0。hash 方案使用五个固定 seed 检查摘要内容敏感性，下表为五组总字节数中位数；这是不同摘要取值，不是五次耗时采样。高频编号仅作架构对照，跳过已有文本中的名称，只有一组确定性结果。

| 表示 | Task-board gzip / Brotli（bytes） | Article gzip / Brotli（bytes） |
| --- | --- | --- |
| 当前长名 | 80,381 / 69,081 | 80,200 / 68,486 |
| 36-bit base64url，含前缀 7 字符 | 79,047 / 68,026 | 79,100 / 67,622 |
| 48-bit base64url，含前缀 9 字符 | 79,534 / 68,386 | 79,576 / 68,061 |
| 48-bit hex，含前缀 13 字符 | 79,904 / 68,483 | 79,689 / 68,088 |
| 60-bit base64url，含前缀 11 字符 | 80,025 / 68,910 | 79,905 / 68,467 |
| 64-bit base64url，含前缀 12 字符 | 80,234 / 69,097 | 80,021 / 68,684 |
| 高频短编号对照，非 hash 方案 | 77,865 / 66,928 | 78,081 / 66,668 |

48-bit base64url 的 gzip 范围分别为 79,520–79,552／79,564–79,585 bytes，Brotli 范围为 68,331–68,442／68,037–68,119 bytes。原始总大小分别从 285,365／278,524 降至 249,445／245,856 bytes，但压缩后收益远小于原始差额。仅 CSS 的 Brotli：当前为 2,886／2,713 bytes；48-bit 为 2,847／2,608；64-bit 反而增至 3,174／2,917。不能把原始字节减少当成传输收益，也不能保证所有输入都获益。

把 48-bit hash 字符表按非名称文本的字符频率置换，未观察到跨两案例、两种压缩算法的一致优势：gzip 中位数为 79,531／79,579（相对默认只差 −3／+3 bytes，位于各组波动范围内），Brotli 为 68,389／68,000，区间与默认方案重叠。均匀摘要换字母表仍近似均匀；它不等于 esbuild 给高频符号分配更短名字。不建议为这种差异引入全图字符统计。

压缩的关键是重复串和符号分布，而非 hash 字典序本身。[DEFLATE](https://www.rfc-editor.org/rfc/rfc1951.html#section-3.2) 组合 LZ77 与 Huffman 编码；[Brotli](https://www.rfc-editor.org/rfc/rfc7932.html#section-7) 还使用上下文建模与静态字典。规则输出仍必须遵守排序契约；只能讨论不改变语义的名称分配顺序，不能按 hash／压缩收益重排有竞争的 CSS。这里没有测 hash 计算耗时、构建加速或端到端加载时间，不作速度排名。

本机一手源码快照、commit SHA 和脚本位于 `artifacts/issue-40-naming-research/`：`fetch-sources.py`、`sources.json`、`compare-names.mjs`、`compression-results.json`、`compression-final.log` 及两份原始／48-bit 改名产物。初次高频编号对照因新名字与已有文本重名而被断言拒绝，保留 `compression.log`，修正为跳过占用名字后通过；没有将失败候选计入结果。未运行浏览器或 Firefox Article，未改变产品命名。

### 短名实现与验证

- 独立 Compiler 使用 `namingMode: 'development' | 'production'`，默认 development。Vite 按 serve/build，webpack／Rspack 按 development／其他 mode 自动选择；Rsbuild 沿用 Rspack。SSR 与客户端必须使用相同命名模式，不能用开发 `ssrLoadModule` 生成的 HTML 搭配生产 CSS。
- 生产名为 `g` 加 SHA-256 前六字节的 base64url，共九字符。开发 atom 为 `g-<property>-<value>-<digest>`；每段标签把非字母数字连字符替换为连字符并截到 32 字符。同一模块的本地类按名称共用 `scope` 标记。标签不承担唯一性，source map／manifest origins 仍承担定位。
- 既有无损长名编码保留为内部规范身份和稳定排序尾键，不再直接输出。引用的局部 marker 先还原完整身份再摘要，避免模式影响下游身份。scope class 列表和最终规则尾键按规范身份排序，绝不按 hash 排序；原排序、复用和 selector 强度不变。
- 每次候选贡献使用独立名称登记表。session 用完整身份及 owner 集合核对所有已提交模块，包含待替换旧版本，防止开发更新时新旧身份占用同名。同身份共享允许；不同身份报 `GSS1402`，失败不更新 generation、schema 或 CSS，也不保留候选占用。成功替换／invalidate 释放不再使用的名字。
- 检测包括各类生成的 class 和 GSS 源码中已知的 `:global()` class；动画名不占用 class 名称。不声称扫描其他普通 CSS、运行时 class 或独立构建的产物；这些不在同一会话的完整集合中。不会为了避碰撞自动延长或重编号。
- 新回归直接检查九字符名称、SHA-256 向量、完整身份碰撞注入、跨模块共享和回收、失败回滚、不同模式依赖身份、模块遍历和机器路径一致性。旧语义断言通过测试专用身份视图读取真实短名对应的规范身份，未修改历史排序 oracle；source map 位置测试仍直接使用公共短名输出。

本次 `corepack pnpm verify`（lint/build/2671 tests/typecheck）通过；默认 Chromium 浏览器脚本通过 128 fixtures、1289 comparisons、38 controls，以及 Vite host、生产 SSG hydration、多页 lazy/hydration/state 控制。保留早期失败和超时记录，最终证据在 `artifacts/issue-40-naming/browser-fourth.json`、`verify-final.log`。另外 `corepack pnpm vite-template:check` 的外部 tarball 消费、开发更新／失败恢复／scope 形状及生产检查通过，证据 `artifacts/vite-template/2026-11-16T03-24-38.432Z/`；复用该 consumer 运行 `handoff-retirement.mjs`，真实 React HMR 的改名交接／回收及迟到请求验证通过，证据 `artifacts/issue-33-handoff/2026-11-16T03-25-15.933Z/`。未运行 Firefox Article、其他浏览器、独立评审或耗时 profiling。

重新构建既有 Task-board 和 Article 后，按调研相同参数逐文件测量 CSS+JS+HTML，未计 map/manifest/HTTP 头/SSR HTML；基线为调研保存的原始产物，不是本轮重新构建旧提交：

| 产物 | raw 前 → 后 | gzip 前 → 后 | Brotli 前 → 后 |
| --- | --- | --- | --- |
| Task-board | 285,365 → 249,445 | 80,381 → 79,557 | 69,081 → 68,396 |
| Article | 278,524 → 245,856 | 80,200 → 79,612 | 68,486 → 68,047 |

Node 22.22.3、zlib 1.3.1-e00f703、Brotli 1.1.0；gzip level 9、Brotli quality 11/text。可重复脚本和结果为 `artifacts/issue-40-naming/measure.mjs`、`actual-sizes.json`，不是速度测量或所有项目收益保证。

## 相邻声明回退组（owner 已批准）

同一规则中相邻、同属性且同 `!important` 级别的声明作为一个不可拆的有序回退组。例如 `display: block; display: flex` 生成一个 class，内部按原顺序输出两条声明，由浏览器选择可用值。不新增作者语法，不把正常文件整体降级，也不以最后一个值代表整组身份。相同有效值的重复也保留，不做新的值等价推理。

- 声明优先级取自值末尾的两个顶层 CSS token：字面的 `!` 和解码后按 ASCII 不区分大小写等于 `important` 的标识符（忽略空白和注释）。例如 `.card{opacity:.4 !\69mportant}.card{opacity:.8}` 的胜者是 `.4`；字符串和函数参数里的同形文本不算优先级。解析后只把值和优先级交给既有排序；来源范围仍覆盖原写法。`@font-face`、`@property` 描述符及关键帧声明沿用不接受优先级的限制，不因转义绕过。
- 值末尾的空白要区分用途。`grid-column-start:slot\ ;` 中被反斜杠转义的空格属于网格线名，与 `slot\20` 同名，与 `slot` 不同。有无末尾分号，读取作者声明或宿主转换后的声明，都不能剪掉被转义的空格或制表符；来源范围包含该字符。自定义属性要保留紧接这种转义的尾注释：`--line:slot\ /**/` 和 `--line:slot\ ` 在 Chromium 145 经 `var(--line)` 替换并非同一结果，不将两者复用为同值。
- 自定义属性值、`@property` 的 `initial-value` 描述符与 `@container style()` 条件的内部注释可能改变匹配结果（例如 [#88](https://github.com/Gogo-Bytes/GSS-l/issues/88) 中 `2px /*sp*/ 5px` 与 `2px  5px` 在 Chromium 145、WebKit 26 上匹配不同，即使 CSSOM 文本相同）。编译器对自定义属性与 `@property` 的 `initial-value` 保留内部注释，对 `@container` 仅在 `style()` 参数块内保留注释（含原生嵌套），并将完整值与条件纳入原子／资源身份、去重与冲突检查；普通声明、其他描述符、非 `style()` 条件、参数块外注释以及既有尾部空白／无意义尾部注释策略不变。
- `ParsedDeclaration` 保留末条声明，`fallbacks` 保留此前候选的属性拼写、值及来源。同拼写的候选在准入前分组；自定义属性的不同等价拼写只在普通 atomic 发射时合并，且必须在作者的同一规则内相邻、importance 相同。即使中间的声明在优化时被丢弃，也不因此变成相邻。组内复用已检查的物理声明及各自来源，不用末条拼写替代前面的候选。
- 原子身份、连续桶复用、跨模块汇总及 hash 包含有序完整候选、各候选的 typed Asset 身份和既有 layer／condition／state／rank／orderSlot 等条件。`block → flex`、`inline → flex`、`flex → block` 和单条 `flex` 不得误合并；来源位置不参与身份。
- 整组参与既有 effect／排序规则，不比较候选值的浏览器支持度。含回退组的 shorthand 及其重叠族不进入安全展开，以免只展开末条或改变组与 longhand 的相对效果。已批准的静态负 px padding 过滤逐候选执行，保留有效候选并更新其来源；不扩大无效值判断范围。一般无效 CSS、跨规则竞争及其他既定边界仍沿用原契约。
- compatibility 分别处理每条候选，再按原序连接物理声明；既有属性变化／无法安全转换的 fallback 与拒绝边界不变。未知属性触发的整模块保留路径也输出完整候选。资源绑定覆盖全部候选，不只处理末条。
- CSS source map 为每条输出声明使用各自原始偏移；共享组仍选确定的主来源，manifest origins 的范围覆盖整组。manifest `value` 为末条，新增可选 `fallbackValues` 表达此前候选，顺序与源码一致。Vite 的有界纯 atom 改名交接不把回退组当作单值 atom；一般更新链路不变。

首版仅支持相邻重复、不新增 CSS 值合法性／支持度求值器、不扩展资源 descriptor 的语法，也不改变选择器准入、ownership 或逻辑／物理优先级。`color: red; color: var(--missing)` 的计算时失效不等于解析时回退，必须仍交给浏览器处理。

回归覆盖完整组身份和复用、重复有效值、importance、shorthand、各既有 selector 输出分支、compatibility、Asset、keyframes、主来源定位及失败恢复。旧失败恢复输入改为非相邻重复，保留拒绝与回滚断言。浏览器在现有默认 Chromium 入口增加六组手写原生 CSS／字面预期／精确像素对照，以及删除实际产物首条回退、交换实际产物顺序两个负向控制；未扩展默认引擎范围。本机证据入口：`artifacts/issue-45-declaration-fallback/`，实际最终检查与提交以 [#45](https://github.com/Gogo-Bytes/GSS-l/issues/45) 为准。

### [同一规则内的简写回退](https://github.com/Gogo-Bytes/GSS-l/issues/83)

对每条声明逐项检查写入效果。如果其中一项由同一规则内的简写胜出，且该简写还写入原声明以外的效果，保留原声明，按既有重要性与书写顺序交给浏览器。例如 `background-color:red; background:contrast-color(white)` 在不支持后一个值时仍为红色。支持它时按简写覆盖。若改成 `background:var(--missing)`，计算时失效仍由浏览器处理。

例如，四个方向的边框简写一起覆盖 `border-color` 时，仍保留原颜色供某一侧简写失效时使用。属性写入表只描述声明生效时的覆盖范围，不能证明浏览器接受某个值。相同写入集合的别名和安全展开后同名的长手仍按原规则剪枝。未展开的简写即使在当前浏览器有效，也可能多保留一个原子。相邻同名回退组、不同规则之间的胜者选择和逻辑／物理顺序不变。

<a id="cross-rule-fallback"></a>

### 跨规则回退暂缓

同一规则内的回退保证不延伸到两条独立规则。`.a { color: red } .a { color: contrast-color(white) }` 在同路径剪枝后只剩后一条。Chromium 145 不支持这个值，因而继承父元素颜色。需要兼容时可写成 `.a { color: red; color: contrast-color(white) }`，浏览器仍能选中红色。跨规则保留候选可能增加原子数量并影响复用，负责人决定本轮保留现有剪枝。

### 非相邻声明：保持原位

负责人确认：`margin:1px; margin-left:9px; margin:<末值>` 的最后一条若不被浏览器支持，上／左边距为 1px／9px；若末值是 `2px`，结果为 2px／2px；若是 `var(--missing)`，计算时失效，两侧为 0px。不能只保留末条，也不能把首条移过中间的长手。`display:block; color:red; display:flex` 同样无需作者改写。

本地元素的有序回退保留各声明与来源，不展开简写，不剪去可能被浏览器选中的值。沿用 scope 绑定、重要性、原生权重及逻辑／物理顺序；普通同级写入保持源码先后，相邻回退仍成组。

同文件不是写入冲突的依据。`.box::before { margin-left:17px }` 写的是伪元素，即使挂在同一个 `.box` 上，也不与元素本身的 `margin` 回退竞争。观察规则或外部目标只写独立效果（例如 `width`）也不阻断该回退。反之，同一元素可以组合不同 scope，因此不能只看类名不同。当前以整条规则为单位，按可能重叠的已登记效果（含逻辑／物理别名）连接；即使经第三条规则间接连到不支持的外部写入，也保守地保留 `GSS1204`。同一主体上的未知写入（包括 `all`）不视为独立。

已支持的本地伪元素规则也能保留非相邻回退。`.a::before { margin:1px; margin-left:9px; margin:gss-unsupported }` 的上／左边距是 1px／9px；如果同一节点还取得 `.b::before` 的样式，两份 `::before` 写入按原有层叠竞争，不与元素或 `::after` 的声明混排。编译器按解析出的伪元素名称区分主体，不为 `before` 或某个属性新增特例。既有伪元素状态歧义检查仍在保留声明之前执行；选择器准入、严格模式和不安全回退诊断不变。

已准入的本地 `:has()` 规则内部也保留非相邻回退。`.box:has(> .child) { margin:1px; margin-left:9px; margin:gss-unsupported }` 命中时改的是 `.box` 的边距，不是 `.child` 的边距。列表按原生 `:has()` 强度竞争，连续多个 `:has()` 仍须全部命中。观察规则之间复用已有声明排序，不改变观察标记或选择器。观察规则和普通本地规则可写入同一元素的同一效果，不因混用而报 `GSS1204`。例如 `.box` 设左边距 5px，`.box[x]` 设 4px，`.box:has(> .child)` 设 9px：后两者共同命中时强度相同，后写者赢；较弱的 `.box` 不能改变这场平局。排序使用整个 `:has()` 的原生强度，不把被观察的子节点当成声明目标。

`.editor:global(.active)` 写到带外部类的 editor 本身；`.editor :global(.active)` 写到 editor 内实际匹配的后代。两者都只导出本地路径。外部规则内部的回退及分支之间的竞争使用同一排序：当可能相互影响的写入均已登记、来自外部规则、条件链相同或其中的查询均已登记，且处在同一层或层顺序已登记时，保留各分支和声明，浏览器判断是否同时命中。单条外部规则内部也按实际写入判断，例如 `marker:url(#arrow); marker-end:none` 保留前者对 start/mid 的写入，后者只覆盖 end，不要求先出现同名重复属性。两条同强度的后代规则分别匹配 `.a`、`.b` 时，`.a.b` 取后写者；更具体的 `.b.strong` 不因写在前面而输。不同外部类名不代表互斥，外部节点也不需要生成的 class。

跨层时保留声明原属的 `@layer`，不按源码顺序重排层。配置 `layers: ['base', 'theme']` 会输出 `@layer base, theme;`：两层同时命中时普通声明由 theme 胜出，两边都标 `!important` 时由 base 胜出。无层普通声明优先于命名层；无层 important 声明则弱于命名层。不同层之间有未登记层时，不以源码位置猜层顺序。

跨条件链时由浏览器判断每个查询是否命中。默认按[统一条件分级](#responsive-condition-order)保序，显式登记的条件仍以配置为准。例如 `conditions.media` 先登记宽度、后登记高度，两者同时命中且其他层叠因素打平时，高度分支胜出。交换源码块不改变结果；交换登记顺序才会改变这个平局。条件链相同则仍按原有声明顺序处理。含同节点外部条件的纯外部规则组支持无条件或已登记条件、无层或已登记层。不同链中存在未登记查询、未知写入及既有 `GSS1206` 保护未放宽。

普通 `.editor` 与 `.editor:global(.active)` 可以同时写入同一个元素。若混合模块只含单节点的本地类及这类外部类条件，且写入效果、使用的条件与层均已登记，则保留各条声明和回退：匹配 `.active` 的规则强于普通基础规则，但基础规则的 `!important` 长手仍能胜过有条件的普通简写。子节点带 `.active` 不会激活父元素上的条件。不要求每条规则只有一个长手，也不要求基础和条件写入的属性同名。本地分支也可带已支持的单节点状态、属性或函数条件。`.editor:focus` 和 `.editor:global(.active)` 强度相同，共同命中时取后写者，普通 `.editor` 不得抬高其中一条。外部条件按实际输出的类节点计数，`:global()` 包装本身不贡献强度；`.active.strong` 比单个 `.active` 多一份强度。这不新增同一分支混写外部类与本地状态的语法，也不覆盖深路径或外部后代目标的混合模块。

## 复合属性先展开

对于能够证明语义等价的 shorthand，在生成 atom 之前，将其展开为受影响的单一属性，再依据声明顺序处理同一规则内的覆盖。例如：

```css
.a {
  margin: 1px;
  margin-left: 2px;
}
```

概念上的结果是 `margin-top: 1px`、`margin-right: 1px`、`margin-bottom: 1px` 和 `margin-left: 2px`。后写的 `margin-left` 覆盖由 `margin` 展开的同名声明；不需要靠 `margin` 与 `margin-left` 之间的排序或 rank 决胜。

顺序反过来时：

```css
.a {
  margin-left: 2px;
  margin: 1px;
}
```

后写的 `margin` 展开后，左边距为 `1px`。此处“后写覆盖”以重要性、上下文等其他层叠条件相同为前提。

如果 shorthand 和 longhand 来自不同 scope，则安全展开后可能产生同名属性的竞争。例如 `.a { margin: 1px }` 与 `.b { margin-left: 2px }` 被组合时，两个 scope 都会涉及 `margin-left`；它们按同属性的组合规则处理。

[CSS Text 的 `word-wrap`](https://www.w3.org/TR/css-text-3/#overflow-wrap-property) 是 `overflow-wrap` 的旧名。两者写入同一 effect；编译器保留胜出声明的原拼写，不因使用旧名而触发整模块回退。不同选择器分别命中时仍各自生效。

<a id="possible-writes"></a>

### V2 简写、兼容别名与不确定的重置

排序要考虑浏览器可能执行的写入。剪枝需要更强的依据，必须确认前一条声明提供的效果已被完全覆盖。

- `columns` 的写入包括 `column-width`、`column-count`、`column-height` 和隐式重置的 `column-wrap`。因此 `columns:2; column-wrap:nowrap` 应保留后写的 `nowrap`。依据是 [CSS Multi-column Layout 2](https://drafts.csswg.org/css-multicol-2/#columns)。
- [CSS Borders 4 的单侧角形状简写](https://drafts.csswg.org/css-borders-4/#propdef-corner-top-shape)各写入两个角。`corner-top-shape` 与 `corner-left-shape` 都写左上角，另一个角仍各自生效。逻辑角和物理角的映射由浏览器决定，沿用 GSS 逻辑在前、物理在后的优先级。
- [Compositing 1](https://drafts.csswg.org/compositing-1/#background-blend-mode) 要求 `background` 重置 `background-blend-mode`。本机 Chromium 145、Firefox 146、WebKit 26 在 `background-blend-mode:multiply; background:red` 下均保留 `multiply`。负责人决定保留两条声明及其竞争顺序，让浏览器判断重置，允许多一个原子。注册表保留可能发生的重置，[剪枝使用的写入集合](../compiler/src/domain/atomization-writes.ts)排除这项不确定写入。纯路径和带条件的规则共用这一判断。
- [模块排序](../compiler/src/domain/module-order-policy.ts)把可能竞争的兼容拼写关联起来，例如 `page-break-inside` 与 `break-inside`、`-webkit-mask` 与 `mask-image`、`border-spacing` 与 `-webkit-border-horizontal-spacing`。去掉 `-webkit-`、`-moz-` 或 `-epub-` 后已登记的属性及已核查的特殊映射（例如 `scroll-snap-margin` 和 `scroll-margin`）只用于排序和复用限制，输出和原子身份保留原属性名。一个引擎接受别名，不代表另一引擎也接受，不能据此互删。`-webkit-margin-start` 按逻辑侧参与竞争，在同权重横排 LTR 下仍由物理 `margin-left` 胜出。

可运行 `pnpm --filter @gss-l/testing property-effects:audit --aliases`。在原有 Chromium 登记表检查之外，[审计脚本](../tests/browser/property-effects-audit.mjs)使用 Chromium、Firefox 和 WebKit 对 MDN 目录、浏览器暴露的属性与前缀候选逐项设置 `initial`，把 CSSOM 枚举的异名写入与模块排序判断对照。查看 `artifacts/property-effects-audit/aliases.json` 中各引擎的 `missing`。这些观察用于发现遗漏，不自动写入生产表，也不证明所有值、别名或隐式重置都已覆盖。

同一命令还从 `localEffectKeys` 反向检查剪枝依据。先将长手设为 `inherit`，再将简写设为 `initial`。引擎支持两者时，长手读回值应为 `initial`。用 `margin` 与 `padding-left` 作为无关对照，后者应保持 `inherit`。结果保存在 `aliases.json` 的 `pruning` 字段，未支持的组合不计入通过数量。此项只验证 CSSOM 对这组关键字的处理，不证明所有具体值都能重置，也不授权新增拆分。

登记写入不授权拆开动态值。测试覆盖[两种声明顺序与跨作用域组合](../compiler/test/fixed-module-ranks.test.ts)，并在[浏览器中切换变量](../tests/browser/declaration-fallback-check.mjs)，区分变量缺失、循环引用和替换后值不合法的结果。

<a id="lightning-probe"></a>

### Lightning CSS 分项对照

运行 `pnpm --filter @gss-l/testing lightning-css:audit`。该[独立探针](../tests/browser/lightning-css-audit.mjs)读取编译器安装的 Lightning CSS，通过 [Declaration visitor](https://lightningcss.dev/transforms.html) 观察简写的 AST。测试将 GSS 分配出的每条长手单独解析，逐个比较对应的具名字段。同时在 Chromium、Firefox 和 WebKit 设置原始简写，检查 CSSOM 枚举出的长手名称和值。完整结果写入 `artifacts/property-effects-audit/lightning.json`。

在 1.33.0 上，现有 16 个盒模型简写可解析出物理四边或逻辑起止项。对照集包含现有分配器接受的 156 组静态样本，共 472 个长手值。该检查覆盖分项分配，未授权更多上下文做拆分，也不代表所有 CSS 的最终计算值。另有 16 组边界输入供版本升级时复查。

| 输入 | 实测 | 对编译器的影响 |
| --- | --- | --- |
| `padding: -5px` | 有四边 AST，三个浏览器均未写入任何长手 | 解析成功不足以证明值有效 |
| `padding: var(--space, 3px 4px)`、`margin: inherit` | visitor 给出 `unparsed` | 保留整条声明，不猜测变量替换或继承结果 |
| `margin: calc(1px + 2px)`、`margin: 1.00000001px` | 分别被序列化为 `3px` 和 `1px` | AST 无法还原原文精度、声明身份和来源 |
| `border: solid red` | AST 有宽度、样式、颜色三项，三个浏览器均枚举出 17 个写入 | 重置仍需 Webref 和浏览器证据 |
| `--theme: 2px 4px`、`future-layout: 1px 2px` | 均为 `custom`，浏览器仅接受前者 | 自定义属性和未来普通属性仍须区分 |

若后续采用结构化分项，建议先在基础设施层旁路比对并保留原 token 与来源。分项可用性、整条声明有效性、属性写入关系和当前上下文能否拆开应分别判定。现阶段不将整表转换结果交给排序或复用，也不引入新运行时依赖。

### 对其他复合属性应用同一决策

先查明 shorthand 实际写入或重置的所有 longhand，再判断每个 effect 的胜出声明。同一规则、同一 effect 且原生强度相同时，按声明位置决定覆盖；属性名更长、longhand 更具体或固定属性键靠后，都不构成额外优先级。较强的 `!important` 先于声明位置；涉及其他规则时还要保留原生强度、可比较上下文和已证明的 GSS 所有权／结构语义。展开后同名 effect 在不同 scope 中竞争时，排序必须保留它们之间需要的相对顺序：rank 是表达这一顺序的机制，不是让 longhand 总胜出的规则。对尚不能安全展开的 shorthand，也必须保留其与竞争声明的必要顺序和实际效果。

属性 effect 登记与值展开是不同的事实：[property-effects.ts](../compiler/src/domain/property-effects.ts) 描述声明可能写入或重置哪些 effect，用于竞争和覆盖判断；[expand-safe-box.ts](../compiler/src/domain/expand-safe-box.ts) 另行限定可展开的属性、值语法、分量分配及竞争上下文。effect 列表本身不证明其顺序对应 shorthand 的值位置，也不提供隐含 reset 的值。例如 `border` 的 effect 包含 border-image 重置项，不能把其值按列表逐项分配。新增属性时先登记完整 effect，再针对具体语法证明展开；未知或不安全情况保留已确认的原路径和 fallback。

判定可移除声明时，必须证明它的**全部** effect 都被覆盖；只覆盖 `margin` 的左侧时仍要保留其余三个方向。不能把运行时才可能相同的逻辑／物理 effect 当成确定相同后剪枝，也不能因为一个值相同就跨越竞争声明复用 atom。涉及 `var()`、CSS-wide 关键字、隐含 reset、资源及复杂值时，只有能证明完整原生语义和来源得到保留才展开；否则执行已批准的现有处理及 fallback。每扩展一个属性族，应在现有测试载体中验证正反顺序、部分覆盖、重要性、不同 scope、来源／source map 和不安全值，并使用独立原生或明确的 GSS 预期。

当前已实现有界的静态 `margin`／`padding`／`inset` 展开：在无需 compatibility 变换、所有属性已登记且全部为普通 ownership 规则的模块中，同一规则包含 shorthand 和对应的物理 longhand 时，或无条件／未分层的单节点 scope 之间存在物理 longhand 竞争时，可将 1–4 个静态 `px` 值或无单位零组成的 shorthand 展开；`padding` 只处理无负号的值，`margin` 和 `inset` 允许负值；`inset` 对应的物理属性是 `top`／`right`／`bottom`／`left`。跨 scope 切片要求所有相关 shorthand／longhand 值均可安全处理，且模块不含其他可能重叠的属性；同一规则切片继续沿用自己的准入条件。展开保留原始声明的位置，selector-list 分支共享声明身份；覆盖仍遵循重要性及相应语义和源码顺序。单独且无竞争的 shorthand、其他值／选择器、兼容性和整模块 fallback 暂沿用原路径。跨规则普遍展开和其他 shorthand 未完成；同属性 rank 与输出位置已按下述保守模型分离。

新增的静态 `scroll-margin`／`scroll-padding` 复用同一四方向展开流程。依据 [CSS Scroll Snap 规范](https://www.w3.org/TR/css-scroll-snap-1/)，二者按上／右／下／左分配 1–4 个值；本切片只接受静态 `px`／无单位零，`scroll-margin` 允许负值，`scroll-padding` 沿用 padding 的无负号判定。没有新增属性注册、隐含 reset 或运行时求值。

新两族仍要求模块全部为已登记属性、普通 ownership 且没有 compatibility 变换；同规则存在对应物理 longhand 竞争时展开，跨规则则要求所有规则无条件／未分层／单节点且全部竞争值可安全处理。额外保守边界是：**模块出现与该族潜在重叠的其他属性（如逻辑方向 longhand／axis shorthand）时，该 scroll 族整体不展开，即使物理 shorthand 和 longhand 写在同一规则中**。这保留现有逻辑／物理输出证明，而不从四方向数值展开推导更宽的别名能力；原 margin／padding／inset 的既有展开条件不变。

`auto`、其他未支持单位、`var()`、`calc()`、CSS-wide 关键字、无法识别的 token／值数量、负号形式的 scroll-padding（包括合法但本切片不展开的 `-0`）、不安全的竞争 longhand、无竞争 shorthand 及原 preserved／compatibility 路径保留既有处理。不把拒绝展开当作“声明无效”，不新增诊断，也不把原 padding 的负值过滤扩大到 scroll-padding。展开保留原声明的 importance 和来源；selector-list 分支共享展开声明对象，两个方向分别存活时仍保留相应来源和 scope membership。

回归以原生 CSS 和字面四方向预期核对正反源码顺序、重要性、独立／组合 scope、负 scroll-margin、未展开变量，并检查 selector-list、source map 与失败更新／恢复。该切片验证的是声明展开和计算样式等价，不新增通用滚动吸附交互承诺；运行证据见 [当前计划](NEXT-STAGE.md)。

逻辑轴切片进一步复用上述五族的静态展开：`margin-inline/block`、`padding-inline/block`、`inset-inline/block`、`scroll-margin-inline/block`、`scroll-padding-inline/block`。根据 [CSS Logical Properties](https://www.w3.org/TR/css-logical-1/#box) 与 [CSS Scroll Snap](https://www.w3.org/TR/css-scroll-snap-1/#margin-shorthand-logical)，1 个值复制到 start/end，2 个值分别写入 start/end；生成的仍是逻辑 longhand，**编译器不把 start/end 映射成 left/right/top/bottom**。方向与书写模式继续由浏览器处理。两个轴的 effect 不重叠，可分别展开；不增加 registry、公开语法或配置。

这十个 shorthand 原先仅接受静态 `px`／无单位零，后续百分比扩展见下；padding 两族要求无负号，其余允许负值。沿用普通 ownership、已登记属性、无 compatibility 的入口，以及同规则存在对应 longhand／受限跨单节点 scope 竞争的条件。逻辑轴额外要求整个模块不存在其自身及两个 longhand 以外的潜在重叠属性；出现物理别名或物理 shorthand 时保留该轴的原路径。比如 `.a { margin-inline: 1px 2px; margin-inline-start: 9px } .b { margin-left: 3px }` 不从本次展开推导新的 alias 组合证明。原有物理展开与 `GSS1206` 准入不改，冲突和重复声明仍在展开前检查。

同规则 `.a { margin-inline-start: 9px; margin-inline: 1px 2px }` 展开后 start 为 `1px`；交换声明顺序后 start 为 `9px`，end 始终为 `2px`，importance 优先。跨 scope 则保留各自完整声明及 membership，再以同属性 rank 和既有输出位置表达组合顺序。展开缓存继续以原声明对象为键，selector-list 分支共享替换身份，source map 指回原 shorthand；失败更新不得污染旧快照。`var()`、`auto`、未支持百分比及复杂值、超过两个值、无竞争 shorthand、非 pure／compatibility／preserved 输入保持原路径；负值过滤仍仅限已批准的普通 padding，不能因拒绝展开而丢弃 scroll-padding 或合法 `-0`。这些约束是有界优化，不是通用 shorthand 解析器；回归与当前浏览器证据见 [当前计划](NEXT-STAGE.md)。

静态百分比切片：在上述入口和竞争条件内，`margin`／`padding`／`inset`／`scroll-padding` 的物理及逻辑轴 shorthand 可以将简单数字百分比与静态 px／零混合展开，原字符串直接分配给各 longhand，由浏览器按各属性和书写模式计算；不自行计算百分比。`margin`／`inset` 接受带负号的百分比；padding 两族仅接受无负号形式。依据 [CSS Box](https://www.w3.org/TR/css-box-3/)、[CSS Position](https://www.w3.org/TR/css-position-3/) 和 [CSS Scroll Snap](https://www.w3.org/TR/css-scroll-snap-1/)，`scroll-margin` 仅接受长度，百分比仍不展开。其他未识别数字形式、`var()`、`calc()`、无竞争声明、潜在别名屏障和 compatibility／preserved 路径保持原处理。

字体相对长度切片：在相同入口及竞争条件内，五族物理和逻辑轴 shorthand 也可展开简单数字 `em`／`rem`，并与已安全支持的 px、零和合法百分比混合。保留单位原文，不在编译器中计算；浏览器依据元素或根元素字号计算（[CSS Values](https://www.w3.org/TR/css-values-4/#font-relative-lengths)）。例如 `margin: 1em 2rem; margin-left: 3em` 仍按声明顺序解决左侧，其余方向保留完整 effect，`scroll-margin` 也接受长度但仍不接受百分比。

padding／scroll-padding 仍不展开任何带负号形式，包括合法的 `-0em`；不能把 `padding: -1em` 作为获准的静态负 px 过滤范围。其他单位、函数、变量、别名竞争及 fallback 仍走原处理。声明来源、importance、跨 scope 排序与 selector-list 约束沿用前述证明；验证及未覆盖范围见 [当前计划](NEXT-STAGE.md)。

不要把拒绝展开的负百分比当成编译期可丢弃声明：此前批准的 padding 无效值过滤只覆盖确定无效的静态负 px；例如 `.a { padding-left: 9px; padding: -1% }` 仍沿用原路径，不能声称此类无效值行为已修复。已在 Chromium／Firefox／WebKit 复现：该例以及 `-1em`、`-1rem`、逻辑轴 `padding-inline: -1%` 原生保留 9px，而当前 GSS 为 0px；合法 `-0%`／`-0em` 两者均为 0px。owner 决定无效 CSS 由作者负责，GSS 不承诺通用无效值识别或修复，也不为这些例子扩大过滤；此前实现的负 px 处理保留。证据见 [当前计划](NEXT-STAGE.md)。百分比展开只在证明全部分量合法后进行，保留 importance、源码顺序、selector-list／scope membership 和 source map；跨 scope 长手值也必须可安全识别，避免混淆不同 scope 的声明身份。当前验证与剩余边界见 [当前计划](NEXT-STAGE.md)。

无效值决策：owner 已批准修复已复现的静态负 `px` padding 误剪枝。对于无需 compatibility、属性均已登记且没有 external target／condition 的模块，原子规划前忽略可确定无效的物理／逻辑 padding shorthand 和 longhand；重复声明和逻辑／物理冲突检查使用过滤后、尚未展开的规则，避免确定无效的声明触发误报；有效重复声明仍沿用既有诊断。`-0` 是合法零值，不忽略。仅当各组成值都是已识别的静态 `px`／无单位零且含真正负 `px` 时判无效；其他单位、复杂值和 `var()` 沿用原路径。compatibility 和整模块 preserved fallback 保留原声明及既有行为，除移除无效声明造成的冲突外，既有有效输入准入边界保持不变。重现与验证见 [当前计划](NEXT-STAGE.md)。

### 安全展开的边界

不能把 shorthand 简单按空格拆词后当作通用解法。含 `var()` 的值可能要在浏览器运行时才能确定；某些 shorthand 会重置不明显的 longhand，值也可能涉及复杂语法。展开需要保留完整效果、声明顺序、importance、资源身份、来源和原生语义。

对于暂时无法证明安全展开的既有输入，沿用当前 shorthand 处理和现有 fallback，不额外拒绝；不能猜测展开结果。同一规则中同强度时，后写 shorthand 可以覆盖先前的 longhand；反向顺序时后写 longhand 覆盖对应方向。更早的 `!important` 声明仍优先。`var()` 在计算时失效也不会让浏览器恢复先前被层叠淘汰的声明，详见 [CSS Variables 规范](https://www.w3.org/TR/css-variables-1/#invalid-variables)。此选择不自动扩大其他语法或改变未知属性的既有 fallback。

<a id="rank-plan"></a>

## 模块内先安全合并、再分级（2026-12-16，[#73](https://github.com/Gogo-Bytes/GSS-l/issues/73)）

每个声明原子默认从 rank 1 开始。先判断哪些写入可以安全共享，再给剩下的写入分级。同模块、同层、其他层叠因素打平时，可能同时命中的未配置查询按声明书写顺序决定胜负。即便两个断点有明确包含关系，后写的 640px 也可以覆盖先写的 1024px。详见[当前实现](#rank-current)和下面的显式配置边界。

**目标优先级**。先保证任意受支持的同模块类组合、条件匹配及动态变化下胜者正确。再保证模块独立，增删无关规则、其他模块或切换注册顺序不改变已有竞争关系与可共享身份。在此基础上尽量共享同一版本，减少重复的 CSS 声明块。统计时同时看导出的 class、实际发出的规则和所有来源，不能靠漏掉声明或合并不同选择器权重来降低计数。跨文件共享原子仍遵守 [#36](https://github.com/Gogo-Bytes/GSS-l/issues/36) 的边界，不保证不同模块的类挂在同一元素时的胜负。

### 三个决定怎样一起工作

以下小例子只考虑可组合的普通本地类、同层同权重的 `color`。每行表示同一模块中不同类各自写入的颜色。等级附着在声明上，HTML 中 class 字符串的先后不参与计算。

| 模块 | 基线 `d383525` | #73 |
| --- | --- | --- |
| 单独红 | 无编号红 | 红 1 |
| 红、蓝 | 红 1，蓝 2 | 红 1，蓝 2 |
| 红、红、蓝 | 两个红共享 1，蓝 3 | 两个红共享 1，蓝 2 |

三个模块一起编译，基线共四个原子，现为两个。把第二行的蓝色加到独立红色之后、再把它删除，红色应一直使用同一 class。连续相同的红色共享 class 时仍要保留各自的导出路径、来源和映射。单纯给缺失的 `atomRank` 填 1 仍会被不同的 `orderSlot` 分隔。

**判定合并之前要看到全部竞争者**。下面三条先后出现，第一条和第三条不能合成同一个红色。

```css
@media (min-width: 640px)  { .early  { color: red } }
@media (min-width: 1024px) { .middle { color: blue } }
@media (min-width: 640px)  { .late   { color: red } }
```

1280px 下，挂 `early + middle` 要蓝色，挂 `middle + late` 要红色。若两个红色共享 class，两个元素拥有完全相同的颜色原子，调换输出顺序也救不回来。即使只在一个文件里，按查询文本先分组再合并同值也会犯这个错误。把中间声明换成 `opacity: .5` 后，两条红色之间没有颜色竞争，允许共享。这里的“连续”只看可能影响同一写入的声明。

### 从绑定到复用的顺序

1. **收集原始位置**。沿用 [order-occurrences](../compiler/src/domain/order-occurrences.ts) 的剪枝前候选。保留选择器分支、目标与来源路径、观察关系、语义规则顺序和声明下标。一个回退序列是不可拆的写入。继续用原有条件分组判断作用域归属和同路径覆盖，另外在同一模块内建立跨三类查询的顺序约束。不要将不同条件送入同一轮覆盖剪枝。
2. **建立必须保留的先后关系**。一条边 `u → v` 表示这两条写入都生效且浏览器需要按顺序裁决时，u 必须先输出。检查实际可能重叠的属性效果、层、重要性、伪元素、作用目标、权重与条件。类名不同仍可能组合。能证明互斥、写入不相交或原生强度已裁决时，不为此增加边。不能证明互斥时保留可能竞争。完整写入等价、且允许共享的声明之间不凭源码距离强加先后，但要保留它们各自与其他写入的边。
3. **确定边的方向**。先沿用已有的绑定与语义强度、逻辑与物理属性、跨规则 `all` 及同规则保序序列约束。在同等可比较的组内，用原始声明位置决定平局，包括跨条件查询的平局。未显式配置时，条件先后只影响怎样排出已决定的结果。禁止把断点包含关系也加为反向硬约束。沿用[本地类与全局规则的边界](#global-before-local)，不把纯全局规则、mark 或资源当作声明原子。
4. **安全合并**。从现有可共享的纯原子和完整的选择器列表分组开始。除去尚未分配的 rank 与位置，层、完整有序条件链及本地标记、发射权重与状态、属性、值、重要性、回退序列、资源绑定和兼容输出都要相符。对所有成员检查已有路径绑定和复用限制。合并后继承双方全部前驱、后继及来源，若压缩节点会产生自环、环、跨过竞争者或改变任一类的匹配，就放弃该次合并。按源码稳定顺序逐次检查合并后的图，不能只检查原图中的直接相邻边。相同查询文本不足以证明可以合并，不同媒体条件也不因同级就共享。
5. **分级并输出**。在模块导出 class 之前计算等级和实际输出位置。最终快照按完整身份去重、汇总来源，不能重新按全项目查询重算各模块等级。先按输出位置、再按同位置的条件顺序排列同层原子。保留原包装链和匿名层边界，允许重复打开同一个媒体查询。后续拼接若把两段相同查询提到一起，必须重新证明没有跨过保序边。

### 优先在同一级内满足顺序

对单属性竞争组，令 `K` 为同一级内的固定条件顺序，来自现有[条件比较器](../compiler/src/domain/rule-order-planner.ts)。它只依赖单条规则和固定配置。不要根据当前项目有哪些查询给 K 分配参与身份的稠密序号。计算 K 时不读取生成的类名、rank、其他模块的注册顺序或本次排序结果。

| 有向约束 `u → v` | 最小级差 `d(u,v)` | 原因 |
| --- | ---: | --- |
| 不同查询链，并且同一级中 K 严格保证 u 在 v 之前 | 0 | 可以在同一级正确输出 |
| 同一条件下不同版本需要保序、条件相等、逆序或无法证明同级顺序 | 1 | 后者升一级，避免依赖类名字典序 |

没有边的两个节点互不限制。级差为 0 的边仍然要参与计算，如果前驱已经在第 3 级，后继最早只能在第 3 级。按模块内无环约束的拓扑顺序计算每个节点的最低等级。

```text
level(v) = max({1} ∪ {level(u) + d(u,v) | u → v})
```

单属性组取 `atomRank = orderSlot = level`。同一固定条件组内输出比较先看层，再看 `orderSlot`，同槽才比较 K，之后比较属性及稳定身份。对每条边，要么后继槽位更大，要么同槽且 K 已经保证先后。按拓扑序归纳，任何合法解都不能比某个前驱的等级加最小级差更早，所以该公式给出**固定合并结果、固定边和固定 K 下每个节点的最低可行等级**。它与可用节点的遍历顺序无关。不能把这项结论扩大为全项目原子数最少。

例如 A 为 640px 红、B 为 1024px 蓝，默认同槽先 A 后 B。下表每个字母代表一条可独立挂载的写入，同一个字母在不同文件中具有相同的可复用身份。

| 模块源码顺序 | 模块内版本 | 1280px 同时挂载 |
| --- | --- | --- |
| A | A1 | 红 |
| A → B | A1、B1 | 蓝 |
| B → A | B1、A2 | 红 |
| A → B → A | A1、B1、A2 | 红，单独去掉最后一个类则蓝 |

汇总只需 `A1 → B1 → A2`。在 800px 下只有 A 命中。加入不相关的 `.foot { opacity: .5 }` 不影响这三份身份。A 与 B 在同槽仍是不同原子。若每条边都升一级，正反两个模块就需要 A1、B1、A2、B2 四份。

**复用边界**。在一个模块内，先按现有纯原子资格筛选，再按完整写入身份寻找可共享的连续候选。例如 `A → B → A` 中两个 A 有一条经过 B 的路径，收缩它们会要求同一个 A 既先于 B 又后于 B。可以先用可达性排除这种合并，再对整组检查。彼此无路径只能说明次序允许，选择器与来源等条件仍要逐项验证。不同模块间不连保序边，独立规划后仅合并完整输出身份相同的候选。若两个模块都写 `B → A`，它们既共享 B1 也共享 A2。

**排序不会改变胜者的前提**。先确定模块内必须满足的顺序，再使用同槽条件顺序降低所需等级。例如源码先写 1024px 红色再写 640px 蓝色，按数值排序会让蓝色过早输出，给蓝色升一级即可。在无配置的同强度竞争中，互换两条规则就应互换胜者。即使对条件的语义推导将来更准确，也只能消除能证明不需要的约束，不能把包含关系当作选择器权重。

### 同属性版本与跨属性位置

有简写、别名、逻辑与物理写入交叉时，保留两套投影。在覆盖所有相关属性的约束图上求 `orderSlot`，同属性版本只对该属性的必要先后关系求 `atomRank`，保留经过其他属性传递的先后要求。可按同属性节点间的可达关系建立投影，沿用上面的最小级差，不能拿其他属性的局部 rank 直接比较。两个值都从 1 开始，均参与完整身份。例如前面有两条竞争的逻辑边距时，第一条物理边距可以是 `(1,3)`，不得与独立的 `(1,1)` 无条件合并。

保留同一源码位置的多分支约束、原有整组保序和身份隔离。两条写入若必须隔离而排序字段之外的身份相同，也必须有明确分离约束，防止在最终去重时重新合并。合并造成环时拒绝该合并。若合并前已出现环，应回到语义优先级、原始位置和分组检查冲突来源，不能用增大 rank、丢边或新增语法拒绝来掩盖。混合属性、跨链结构选择器及原有强制保序组仍需单独证明。

### 为什么不承诺整个项目的最少原子数

固定同槽顺序 `A < B < C`，C 为 1200px 绿色。B 单独出现时必须是 B1。在 `AB + B` 两个模块里，AB 选 B1 才能做到共两份。在 `AB + CB` 里，CB 必须让 B 在 C 后面，最早是 B2。此时想只用三份，AB 也要选 B2。若 AB 的 class 必须独立于其他模块，两个项目的最优选择不能兼得。

采用稳定的模块局部最早分配。不同文件在各自编译时都得到相同的首级身份，后续相同版本也能共享。若为减少最后一份重复而在聚合阶段重选版本，已经导出的 class、React 静态替换、增量更新及宿主缓存都要考虑重新绑定。本设计不引入这种全项目重排。

### 设计验证，基线 `d383525`

- **基线编译器与手写目标 CSS**。上面的红、蓝、红反例在 Chromium、Firefox、WebKit 各自核对 500、800、1280px 和所有 8 种挂载子集。每个引擎在 1280px 都有两个偏差，即 `middle + late` 和三者全挂时当前为蓝、源码预期为红。手写三原子产物符合独立预期。中间改成透明度的对照只需两个原子，两种产物均与预期一致。此处只验证目标可行性。
- **分级下界**。四个按先后编号的节点共 6 条可能的前向边，枚举 64 个边子集和每个节点 3 种 K，得到 5,184 个有向无环图与条件组合。逐个穷举每个节点 1 至 4 级的 256 种分配，用每条边的最终 `(级别, K)` 必须严格递增作为独立判据。上述公式给出的每个节点等级都等于合法解中该节点的最小值。未验证从任意 CSS 构图的正确性。
- **复用对照**。用 A、B、C 的非空无重复排列产生 15 种模块，任取两种不同模块组成 105 对。每个字母代表能够独立挂载的类，只有一种属性，所有条件可以同时命中，各模块必须完整保留自己的相对顺序。统计去重后的 `(字母, 级别)` 数量。另从短到长枚举能同时包含两个模块为子序列的字母串，作为允许全局重排时的理论下界。

| 模型 | 达到理论下界的模块对 | 与每步升级相比 |
| --- | ---: | --- |
| 每个竞争者都升一级 | 42 / 105 | 基准 |
| 同槽能保序则复用该级 | 76 / 105 | 37 对减少、66 对相同、2 对增加 |

多用一份的两对为 `AB + CB` 和 `AB + CBA`。以上是小模型的完整枚举，不能外推为真实项目复用率。测试脚本和原始结果在本机 `artifacts/rank-design-d383525-d93F8p/`，文中给出复算条件。

### 实施与回归证据

1. **首级身份**。独立红、红蓝、红红蓝三个模块合计两个颜色原子，分别保留四个和两个来源。开发和生产命名、增删后续竞争者、反向注册、删除恢复与失败回滚见[复用测试](../compiler/test/fixed-module-rank-reuse.test.ts)。首级采用原独立版本的短名输入，升级前显式编码首级的类名会变化。各宿主应从同一版编译器重建。
2. **安全合并**。同一原始位置的选择器列表及所有绑定整体检查。祖先上的 `:has()` 只作为祖先限定，候选和发射都只展开目标节点上的观察分支。查不到绑定属于内部错误，不能悄悄降到首级。相同纯写入可越过证明不相交的声明，不能越过有竞争关系的中间写入。
3. **媒体交错**。[编译器测试](../compiler/test/v2-zero-blocking-contract.test.ts)和[浏览器对照](../tests/browser/current-condition-check.mjs)覆盖正反顺序、同槽共享、拆分同一查询、视口往返与混合属性。三引擎复核上述交错例及透明度对照，144 组均符合独立预期。用真实编译器正反注册上述 105 对模块，规则数均与同槽模型一致，各模块可见的颜色顺序均与源码一致。
4. **条件资源**。对 `@keyframes` 和 `@property`，[资源排序](../compiler/src/application/conditional-resources.ts)只重排同模块、同层、同名、同种资源在同一固定条件组内已有的输出位置。普通资源和保留块一起比较，复用声明的互斥判断与级差函数，不生成 class。同模块内等价的重复定义按最后一次出现排位，仍保留全部来源。跨模块共享的无条件 `@property` 只输出一次；同名注册中只要有条件分支，[项目级注册检查](ARCHITECTURE.md#property-registration)就要求全部定义来自同一模块，不再跨模块排列条件块。[同名动画](ARCHITECTURE.md#keyframes-ownership)无论是否有条件都只能在一个模块里定义。动画保留作者名。[字体](ARCHITECTURE-DIRECTION.md#font-face-order)不参与条件分级，顶层与条件字体共用源码顺序。
5. **交付链路**。用[资源回归](../compiler/test/conditional-keyframes.test.ts)、[来源映射](../compiler/test/css-source-map.test.ts)、[开发热更新](../integrations/vite/test/dev-css.test.ts)和[异步分块构建](../integrations/vite/test/production-assets.test.ts)检查重排后的资源、引用与 CSS。三引擎对照先写条件再写基础定义、两条同时命中的正反断点。Vite 生产预览中宽度从 1280px 经 800px、500px 回到 1280px 后，前后两种类组合仍分别显示蓝、红。

**显式配置仍待决定**。先写 1024px 红、再写 640px 蓝，配置却将 640px 排在 1024px 前面。1280px 下，无配置按源码为蓝色。显式冲突的两个选项如下。

- 配置只定义同槽的 K，保留作者顺序，仍为蓝色。用户可以控制默认排列，不能通过配置翻转实际竞争。
- 同时登记的查询由配置裁决，结果为红色。若另有未登记查询穿插其间，需先确定配置与源码约束冲突时的处理。例如源码 `A → X → B`、只配置 `B → A` 会形成环，不能直接叠加三条边。

两种选项仅涉及显式配置和源码冲突的情形。未配置的三类查询统一按 [#85](#responsive-condition-order) 处理。

## rank 只处理同属性 atom 的优先级

在同模块多个 scope 组合时，若生成的 atom 写入同一属性，rank 用来保留约定的优先级。例如：

```css
.a { color: red; font-size: 10px; }
.b { color: blue; border: none; }
```

当 `.a` 和 `.b` 用于同一元素，在其他强度相同时，后写的 `color: blue` 应胜出。概念上可以让红色 atom 为 rank 1、蓝色 atom 为 rank 2，并让 rank 2 在 CSS 中后发。无关属性不应仅因这些 `color` 声明而被提高 rank。

rank 数字与生成的 class 名在本文中仅是示意；当前实现有无 rank 的身份等细节，不应直接据此推断最终编码。rank 不负责解析 `writing-mode`、`direction` 或覆盖浏览器的原生层叠强度。

### 同值 atom 的复用

保持 authored order 时，相同属性和值也不总能共享一个 atom：

```css
.early  { color: red; }
.middle { color: blue; }
.late   { color: red; }
```

如果分别组合 `early + middle` 和 `middle + late`，预期分别为蓝色和红色；两个红色需要保留各自相对蓝色的位置。连续且满足安全条件的相同声明可以复用，但不能跨过竞争声明，或丢失 scope membership 与来源身份。

## 不同属性使用固定输出顺序

逻辑属性与物理属性不是同名属性；它们可能在某些书写模式下映射到同一物理位置。目标是允许二者共存，保留两条声明，并参考 Tailwind 的处理方式约定稳定的属性输出顺序：**逻辑属性先、物理属性后**。浏览器决定它们在当前节点上是否重叠。

```css
.a { margin-left: 2px; }
.b { margin-inline-start: 1px; }
```

概念上，这两个属性各自可以处于 rank 1；按固定属性顺序输出时，`margin-inline-start` 在 `margin-left` 前面。在同等原生强度下，横排 LTR 时两者均作用于左侧，物理属性后发并胜出；横排 RTL 时分别作用于右侧和左侧，可同时生效。HTML class 的书写顺序本身不决定 CSS 规则顺序。

这一方向也适用于讨论中的同一规则写法：

```css
.a {
  margin-inline-start: 1px;
  margin-left: 2px;
}
```

可原子化的 pure ownership 规则内及跨规则累积的已登记逻辑／物理 longhand 对已不再仅因潜在重叠而被 `GSS1206` 拒绝；shorthand 和其他上下文仍保留现有准入保护。会进入 preserved 模式的模块仍保留原冲突拒绝：该模式按 authored 顺序输出，尚不能保证固定属性顺序。浏览器决定选择器权重。同属性编号与跨属性输出位置分开，具体模型见下文。未来官方文档应向用户解释固定顺序和覆盖行为。

Tailwind 参考：[margin utilities](https://tailwindcss.com/docs/margin)、[冲突 utility 的处理](https://tailwindcss.com/docs/styling-with-utility-classes#conflicting-utility-classes)。这是对处理思路的参考，不意味着 GSS 完全复制 Tailwind 的语义。

## 与当前实现的差异

- 当前 `atomRank` 已在同属性内独立编号；effect 竞争族仍负责跨属性语义与输出位置 `orderSlot`，并保留未展开 shorthand 的原有顺序。更宽的跨位置复用尚无证明。
- 当前 `GSS1206` 仍对部分 shorthand 和非 pure ownership 上下文的逻辑／物理组合予以拒绝；目标方向的完整准入范围待设计。
- 当前实现通过 effect registry 处理 shorthand 和部分胜出，并不等同于本文提出的“安全展开后再处理 atom”的完整流程。
- 现有 ownership／结构证明、effect 竞争族及其输出投影保持不变。本次分离不建立新 selector 语义，也不证明移除竞争族或跨输出位置复用安全。

## 后续设计和验证问题

1. 定义每类 shorthand 的安全展开条件、完整 reset effects，以及不能展开时的行为。
2. 同属性 rank／输出位置的分离已落地；后续若改变竞争顺序或复用范围，必须重新证明其与 ownership／结构关系、声明顺序和 scope 组合一致。
3. 保持输出比较器只比较 `orderSlot`，不比较不同属性的 `atomRank`；未来若替换投影，需证明其仍无环且保留未展开 shorthand 的顺序。
4. 核对 `!important`、layer、条件、伪元素、selector-list 分支、source map 和资源身份；不丢失来源或 scope membership。
5. 设计与现有行为的迁移和独立预期，覆盖正反声明顺序、LTR／RTL、不同 writing-mode、scope 组合、shorthand 部分覆盖和失败恢复；不把现有测试改成自我对照。

这些是待设计和验证的问题，不代表已经发现具体实现缺陷，也不自动授权扩大其他 CSS 语法或改变公共 API。

## 排序约束与当前内部模型

### 已实现的 occurrence 身份边界

`compiler/src/domain/order-occurrences.ts` 集中排序输入的具体模型与收集：`OrderBinding` 表达规则分支和 target／source／observation 绑定，`OrderInstance` 保留 planner 的强度、来源位置及声明集合，`OrderOccurrence` 将绑定与当前语义规则中的声明及其下标连接起来。该规则已完成适用的安全展开，声明仍携带原始来源。rank 规划使用该模型，生成阶段按具名绑定查询 rank；已有 instance 的路径直接来自 planner。

`OrderBinding` 的 rule／targetPath／sourcePath 字段从现有 planner instance 类型选取，避免重复定义后逐渐偏移；observation 是排序绑定的额外字段。这只是共用字段契约，不能据此把 descendant、结构和 observation 的蕴含／互斥证明合并。

身份采用本次 contribution 准备中的声明对象编号、规则分支对象编号，以及 target／source／observation 的序列化值。保持现有编码，不对 observation 做新的等价归一化。它只用于本次规划和查询，不写入公共 API，也不直接作为 class 名或复用证明。

- selector-list 分支即使共享声明对象，也不能合为一个 occurrence：例如 `.a::before, .a::after` 的主体不同，`.a:focus, .a:where(:checked)` 的谓词也不同。
- 同一规则绑定到不同目标或状态来源时必须分开；单次 `:has()` 的不同 observation 保留独立身份。连续多次调用以完整规则分支与目标绑定一个 occurrence，输出身份保留每次调用的备选项与组间边界。重新构造但值相同的路径可查回原 occurrence，不能依赖路径数组对象相同。
- 收集读取 `instance.rule.declarations` 及其下标，保持候选竞争范围；不能改成已经剪枝的 `instance.declarations`，否则竞争者可能丢失、声明顺序位置可能移动。这里的下标属于展开后的语义规则，不是 parser 源码偏移。相同完整身份继续沿用原 Map 去重行为。
- occurrence 分离不禁止最终 atom 复用；复用仍由现有完整连续桶、安全条件和来源汇总决定。`.early{color:red}.middle{color:blue}.late{color:red}` 仍不能将两个红色跨竞争者合并。

该身份收集切片是行为保持式重构；当时未改变 effect 竞争族编号及最终输出策略。随后完成的 rank 分离见下文；selector 条件平行数组已迁至节点，ownership 名称路径已改为从只读节点按需派生，不增加缓存；各关系 planner 的专用绑定模型仍未整体统一。验证使用既有排序／复用／来源／收敛测试，并将 534 个既有排序 fixtures 的完整 replacement 与 finalize 输出和重构前基线逐字段比较；证据见 [当前计划](NEXT-STAGE.md)。

### 持续适用的排序约束

本地 selector 节点的状态按既有顺序规范化，保留每个伪类出现的次数。`:focus:focus` 和 `:focus` 在相同元素上触发，前者多贡献一个类权重，因此输出 selector 及 atom 身份须区分两者。`:where()` 自身的权重仍为零。局部 marker 的 scope membership 可以去重。

先保留每个 selector 分支、声明位置和 target／source／observation 绑定为独立 occurrence；按 layer、条件、伪元素主体和 importance 等现有上下文规则处理，不把原生 specificity 简化为可跨上下文比较的一个分数。生成规则时继续由浏览器处理原生强度。

对于可证明会竞争且处于可比较上下文的 occurrence：

1. **选择器**按原生权重竞争，不赋予运行时条件额外层级。
2. **固定属性约束**对已登记的方向别名保持逻辑属性先、物理属性后。潜在重叠本身不足以删去任一声明。
3. **同属性约束**按作者规则和声明位置决定先后。不同属性的本地 rank 数值不可比较。
4. **复用**：只有合并后仍能满足所有相关约束、scope membership、来源与原生强度时才能共享 identity。图中两点合并可能引入环，即便合并前两点之间没有直接边，因此连续相同值本身不是完整证明。

验证本次分离及后续设计使用以下独立预期，并覆盖相反 authored 顺序：

- `.a{margin-inline-start:1px;margin-left:2px}`：两个声明保留，物理后发；横排 LTR 左侧 2px，RTL 左侧 2px、右侧 1px。
- `.a{margin-inline-start:1px}.b{margin-inline-start:2px}.c{margin-left:3px}`：两个逻辑声明都在物理声明之前，`a+b` 保留同属性后写胜出；`b+c` 重叠时物理后发。物理属性的本地 rank 不得与逻辑 rank 直接比较。
- `.root > .item{margin-inline-start:1px}.root .item{margin-left:2px}`：两个选择器原生强度相同并同时命中时，按登记属性策略由物理属性后发胜出；不把普通 ownership 路径当成必有的 DOM 祖先。
- `.early{color:red}.middle{color:blue}.late{color:red}`：`early+middle` 为蓝、`middle+late` 为红；复用不能跨过竞争声明。
- `margin` 与 `margin-left` 的两种 authored 顺序：安全展开后分别得到左侧 2px 和 1px；同一属性的 `!important`、各 scope 的部分胜出、原始来源与 map 均需保留。

这些用例需要由既有 compiler、独立浏览器／literal oracle 和会话恢复载体验证；不以当前实现的输出作为新策略的唯一预期。`var()` 等无法安全展开的已支持输入暂时沿用当前处理和 fallback。


<a id="rank-current"></a>

### 已实现：属性内编号与跨属性输出位置

[#73](https://github.com/Gogo-Bytes/GSS-l/issues/73) 的[分级公式与反例](#rank-plan)适用于下述实现。更早章节中的基线数字仅说明演进过程。

`fixed-module-ranks.ts` 给每个绑定的声明分配 `{ atomRank, orderSlot }`，默认 `(1,1)`。层、重要性、伪元素、固定条件和可能重叠的属性效果限定候选。先按逻辑与物理属性优先级、规则顺序和声明下标形成无环的先后顺序。强制保序的声明序列仍保留，剪枝继续使用完整条件链。

1. **合并**按完整来源位置检查纯原子。向前寻找首个可能竞争的位置，跨过的每个位置都必须与待合并写入不相交。只有两端整组均合格且身份相同时才收缩。所有成员共享位置，保留各自路径及来源。当前只有简单的整数 px 视口宽度闭区间存在严格间隔时，才判定媒体互斥，端点相等、相对单位、复杂条件和未知语法均保守处理。
2. **分级**在合并后沿前驱计算最早可用槽位。每个位置还保留各属性可达前驱中最大的 `(atomRank, K)`，使经过简写等其他属性的约束仍能传到后续同名属性。首级首槽采用原独立版本的省略编码，其他组合显式编码两者。命名与最终去重共用规范身份。
3. **输出**依次比较层、固定条件、槽位、完整条件 K、属性及稳定身份。样式声明和同名资源都从固定条件中逐类移除未配置顺序的媒体、功能和容器查询。对样式声明，连续的 `@scope` 在固定条件中共用一个占位，保留与其他固定条件的相对位置，完整根和边界只在同槽内比较。实际 CSS 包装仍保留完整原链。若某类查询显式登记了顺序，样式声明保留该类已登记项和条件结构，未登记的同级查询共用后置位置。资源保留[各固定条件组](#responsive-condition-order)原有位置。该兼容处理不决定未来显式配置和源码冲突时的产品行为。

例如 `.a{margin-inline-start:1px}.b{margin-inline-start:2px}.c{margin-left:3px}` 的 `(atomRank, orderSlot)` 分别为 `(1,1)`、`(2,2)`、`(1,3)`。物理属性的局部 rank 1 不会让它跑到第二条逻辑属性前。对于 `.a{margin:var(--space)}.b{margin-left:9px}`，两属性各为 rank 1、输出位置依次为 1 和 2；交换源码时输出位置交换，不强制 longhand 胜出。

**先绑定路径，再讨论 rank。** `.button` 与 `.panel .button` 不是因末名相同就要互争的两个 DOM 选择器。先按[完整 scope 路径](ARCHITECTURE-DIRECTION.md#scope-path-selection)确定每个目标具备哪些声明；rank 负责保住输出顺序，不授予 scope 成员资格。`collectOrderOccurrences` 的绑定键包含具体 `targetPath`，并不限于长度 1；同模块多个 scope 可显式组合，排序仍须维护模块内约束。#68 按目标路径检查潜在竞争写入；纯 ownership 前缀不构成额外 DOM 条件。不能仅以路径长度断言需要真实 DOM 关系或专门的属性排序算法。

同节点条件和函数选择器也需满足源码保序。插入更弱的 `.a:focus` 不能改变 `.a:hover:focus` 与 `.a[data-on]:hover` 的平局。`:is()` 按参数列表最大权重判断，`:where()` 始终零权重。选择器渲染保留这些差异。

**为何输出位置必须进入身份**：模块 A 中 `margin-left:1px` 可能在输出位置 2，模块 B 的相同属性／值／rank 1 却需要在三条逻辑声明之后、处于位置 4。若只按属性／值／局部 rank 复用 class，汇总时保留 A 的较早位置会破坏 B 自己的 scope 组合；这里并没有在同一节点混用两个模块。保留输出位置避免这种新合并，仍允许满足原条件且位置相同的共享。生成 class 因增加 `--order_` 片段而改变；公共配置、manifest 字段和作者写法不变。class 字符串应由当前 schema／导出取得。

**保持语义的依据**见[最小级差证明](#rank-plan)。实现保留复用屏障。未证明互斥的选择器可能多占一个位置，未承诺对任意 CSS 找到全局最少的原子集合。

前一版的历史验证包括独立编号、多档逻辑／单档物理、未展开 `var()` 正反顺序、不同模块不同输出位置的复用隔离、失败更新／恢复／插入顺序收敛，以及名称编解码。既有 534 个排序 fixtures 在把新名称映射回旧输出位置编码后，replacement 和 finalize 输出一致；source map 的列编码因名称长度改变而不作字节比较，来源及 sources 仍比较，map 由现有 source-map 回归检查。三引擎／原生证据与最终检查结果见 [当前计划](NEXT-STAGE.md)。本次未扩大 shorthand 展开、准入、compatibility 或 preserved fallback 范围。

### 既有 box 安全展开策略的扩展边界

[`box-shorthand-values.ts`](../compiler/src/domain/box-shorthand-values.ts) 对已分好的值分量做两件事：检查已审核的值域，按语法顺序把值完整分给 start/end 或 top/right/bottom/left。例如 `margin:1px 2px 3px` 得到 `1px/2px/3px/2px`；若有 `var(--space)`，返回 `undefined`，不是空写入或无效值诊断。分配目标必须覆盖完整的已登记写入；写入表只校验集合，不决定参数位置或许可展开。

`expand-safe-box.ts` 的 `boxExpansions` 保留旧的准入次序（每族 physical → inline → block，最后 border-width）。它检查竞争声明、fallback 和 scope 隔离，再按原位置替换，保留共享声明的来源及 importance。静态负 padding 的过滤仍是单独的窄规则，不能因为分配失败就删除声明。

声明值两端的格式空白和简单数值之间的分隔符遵守 [CSS Syntax 的空白定义](https://www.w3.org/TR/css-syntax-3/#whitespace)：空格、Tab 和换行（CR、FF 先规范为 LF）。`U+00A0` 不是分隔符，`1px<U+00A0>2px` 是一个带非法单位的尺寸，不是两个长度。在已登记的 box 简写及其长手中，若静态词法证明整组候选值均因此无效，则该组不参与原子剪枝；前面的 `margin-left:9px` 仍生效。若相邻组还有有效或待求值的候选，就按原序交给浏览器。注释、函数参数或自定义属性中的字符不作这项无效证明；preserved／兼容回退仍发射原序列。见[原生与旧生产结果](https://github.com/Gogo-Bytes/GSS-l/issues/70#issuecomment-7268788910)。

这不是新的公共注册 API，也不扩大 CSS 范围。property-effect registry 表示已知写入／reset effects，不自动证明 shorthand 可以展开；不能直接遍历所有已登记 shorthand 生成展开策略。现有分配算法仅处理双侧／四侧值列表，新形状或隐含 reset 需要另外证明。margin／padding／inset 物理同规则路径、scroll 及逻辑轴的隔离差异，负零的现有保守准入、`var()`／复杂值和 compatibility／preserved 边界均保留。

新增族时应先确认完整 effects、值域、目标次序、别名隔离及源码覆盖，再加入策略；后续已按 owner 授权加入下述有限 border-width 策略；其他族不自动准入。验证与完整输出对照见当前计划。

### 已实现：有限 border-width 安全展开

2026-10-30 owner 批准并实施有限范围。沿用现有 pure ownership 原子化入口：无 compatibility、无 external、整模块 effect 已知且规则形态允许时，才考虑展开；preserved 和其他上下文保持原路径。

- 每条规则恰有一条 border-width，并有至少一条对应物理侧宽度；shorthand 的 1–4 个值和本规则物理侧值都必须是现有简单非负 px／无单位零识别子集。关键字、相对单位、百分比、var()、calc()、负值及带负号的零保留原声明，不新增报错或无效值过滤。
- 模块中存在其他潜在重叠 shorthand／逻辑属性时不展开。为保持跨 scope 原行为，若有任何参与宽度竞争的独立声明不属于本规则，也不展开；同 selector 名的另一条 authored 规则同样隔离。selector-list 的分支共享声明对象，仍可展开并保留共同来源。不与宽度竞争的其他声明不构成这一屏障。
- 目标顺序为 top／right／bottom／left，按原位置替换为四条 longhand，保留 importance 和 source span；同属性后写胜出、importance 优先仍由原解析与排序处理，不引入 longhand 天然优先级。两侧同等 importance 时，border-width:1px 2px 后接 border-left-width:9px 得到 left=9px，反向顺序得到 left=2px。

**等价依据与限制**：[CSS Backgrounds and Borders §3.3](https://www.w3.org/TR/css-backgrounds-3/#border-width) 定义 border-width 只设置四侧宽度及 1–4 值的分配方式；不同于 border 总 shorthand，它不重置 border-image。这里仅保留无需求值的值字面量，并排除外部竞争，故原位置的完整四侧替换保留写入和覆盖顺序；未展开关键词、CSS-wide 值或更大 shorthand，不能由此推广到未知 reset。原子形态、class 和复用机会可以改变，不承诺更少 CSS 或性能收益。

内部策略增加相对单位许可和跨 scope 许可；旧五族保持原配置和 physical → inline → block 次序，border-width 在它们之后处理。来源对象按原共享缓存产生展开声明；ResolvedTarget 的存活 occurrence 不替代排序的剪枝前候选，atomRank／orderSlot／复用屏障保持现状。

验证使用既有 fixed-module-ranks、css-source-map 和 atom-ranks 浏览器载体：正反顺序、1–4 值／零、四种 importance、selector-list 共享 class 与来源、原始 source map、跨规则／别名／非 pure／非法值保留、重复诊断／LKG／恢复和 compatibility／preserved。浏览器仍以 authored shorthand 作独立 native oracle，增加四侧计算值及精确图像检查和宽度篡改负对照；执行结果见当前计划。

## Atom 复用核查与下一切片提案（2026-10-31）

owner 已要求从逐族 shorthand 扩展转向 atom 身份与 class 复用，先以具体输出确定收益与屏障。owner 随后确认下述有限物理 longhand 复用范围，现已实施；核查时的基线和实施后状态分别记录。

### 三层身份与决策位置

1. `order-occurrences.ts` 标识声明／selector 分支／实际绑定，以保留剪枝前竞争者；它不是输出 class identity。
2. `fixed-module-ranks.ts` 建立潜在重叠连通组及原始位置，先合并合格的连续写入，再分配 `(atomRank, orderSlot)`。
3. `readable-name.ts` 编码完整 atom 身份；`finalize-snapshot.ts` 仅汇总相同身份、全部 origins 与 sources，不再次猜测安全复用。资源仍按绑定身份区分，observed 声明还保留 emitted selector 区别，避免不同 selector-list specificity 被误合并。

不建议新建通用去重框架或在 finalize 中仅按 property/value 合并。当前决策已集中，首个机会在方向属性的保守屏障，而非缺少新的架构层。

### 实施前可复现结果（基线 fee4909）

以下数字来自公共 compiler session 的实际输出，括号为 `(atomRank, orderSlot)`，不是建议的新排序编号。

| 输入 | 当前输出 | 结论 |
| --- | --- | --- |
| `.a{color:red}.b{color:red}.c{color:blue}` | red `(1,1)`、blue `(3,3)`，red 汇总两个 origins | 相邻纯 atom 已可复用，后续版本不重编号 |
| `.early{color:red}.middle{color:blue}.late{color:red}` | 三条，分别 `(1,1)`、`(2,2)`、`(3,3)` | 两个 red 必须隔离，early+middle 与 middle+late 的预期不同 |
| `.a{margin-left:1px}.b{margin-left:1px}.c{margin-left:2px}` | 三条，分别 `(1,1)`、`(2,2)`、`(3,3)` | 整组只有同一种属性，仍因方向属性屏障禁止相邻复用；这是保守机会，不是渲染错误 |
| `.a{margin-left:1px}.x{color:red}.b{margin-left:1px}` | 两条 margin-left，加一条 color | 是否连续应在竞争组内判断，不按整份源码的物理相邻判断 |
| `.a{margin-left:1px}.b{margin-left:1px}.x{margin-inline-start:2px}` | 逻辑 `(1,1)`，两条物理 `(1,2)`、`(2,3)` | 已涉及跨属性投影，首个提案继续保留屏障 |
| `.a:hover{color:red}.b:hover{color:red}` | 两条 red | 上下文复用不在既有连续纯 atom 范围内 |
| `.a,.b:hover{color:red}.c{color:red}` | 三条 red；a 与 b:hover 同原始桶 | 不能用纯分支为同桶的状态分支授权移动 |

跨模块反例也已重放：A 为 `.a{margin-left:1px}.x{margin-inline-start:2px}`；B 为 `.b{margin-left:1px}.x{margin-inline-start:2px}.y{margin-inline-start:3px}.z{margin-inline-start:4px}`。两条物理写入同为 rank 1，输出位置却分别为 2 和 4；B 自己的 b+z 组合要求物理 1px 在逻辑 4px 之后。若抹掉位置并沿用 A 的较早位置，便破坏 B 的组合。该问题不依赖跨模块同节点混用，不能以“不支持跨模块竞争”为由删除位置身份。

### 已实现：隔离物理 longhand 的连续复用

首个切片只放宽方向屏障的一种情况：在原有同 layer／conditions／pseudo subject／importance 的**完整剪枝前竞争组**中，所有 occurrence 都是同一个已登记物理单 effect longhand。属性识别复用既有方向登记与 effects：方向登记为 physical，且 effect 列表恰为属性自身；不能把任意多 effect shorthand 或逻辑方向一起放开。

仍要求原始桶中的每个 occurrence 都满足现有纯单节点／单目标、无状态／属性条件／observation／pseudo／external／source binding的约束；连续桶的 property、原始 value 拼写和 importance 必须相同。不越过不同值或不合格桶，不按目标名推断互斥，不归一化颜色／单位，不变更资源身份。不相关属性不构成该组的竞争者；不同属性只要通过 alias／shorthand 连入同组，就保持原屏障。

例如 1px、1px、2px 在 #73 后为 1px `(1,1)`、2px `(2,2)`。a 和 b 使用同一 class，manifest 保留两处来源。跨模块汇总仍核对两个位置字段。

这类输入已减少重复 class／CSS 规则，没有全项目体积或性能收益数据。生成 class 与 scope 映射可能变化，旧方向屏障测试按新授权拆为孤立物理正例和混合方向／shorthand／上下文负例。此项为 owner 明确批准的复用范围变更，不是渲染 bug 修复。

回归使用现有 reuse／source-map／convergence 和浏览器载体，覆盖：不同值分隔、纯与状态混合 selector-list、强 ownership／结构、importance／layer、逻辑别名和未展开 shorthand 保留、跨模块 slot 隔离、来源汇总、失败更新／恢复与插入顺序收敛。使用独立预期，不能只比较新旧输出或删除旧屏障断言。compatibility 的转换／fallback 准入与 preserved 输出路径不变；通过 compatibility 分析而继续原子化的物理 longhand 也可按相同条件共享，整模块 preserved 不经过复用。安全 shorthand 展开后产生的物理 longhand 同样依据实际完整竞争组判定，不按来源豁免屏障。不新增框架或验收项目。

### 核查基线与实施证据

Compiler build 与已有三组定向测试 **435** 项通过：fixed-module-rank-reuse（81）、fixed-module-ranks（345）、readable-name（9）。八组公共会话探针保存原始 CSS、schema、manifest origins 和解码身份；见 `artifacts/atom-reuse-analysis/{probe.mjs,results.json,probe.log,build.log,tests.log}`。这是实施前的现状证据，不代表新算法验收。实施验证见当前计划和 `artifacts/physical-longhand-reuse/`；保留 feature-red 与首次全仓旧断言失败记录，不启动性能 profiling。

### 已实现：完全相同条件链内的纯 atom 连续复用

`1080947` 已完成无条件物理 longhand 的有界实现。随后核对当时的条件屏障：`reusablePureOccurrence` 要求 conditions 为空，所以 `@media (min-width:1px){.a{margin-left:1px}.b{margin-left:1px}.c{margin-left:2px}}` 实施前仍输出三个 class。对已登记 media／supports／container 各一组公共 session 探针均复现，保留完整 schema／snapshot 于 `artifacts/physical-longhand-reuse/conditional-probe.json`，这是现状核对，不是新能力验收或性能测量。

2026-10-31 owner 已确认并实施：只允许**完整有序 conditions 链完全相同**的、原本满足所有其他复用条件的纯 atom 连续桶共享。覆盖当前可复用的非方向属性和已批准的隔离物理 longhand；同 layer／importance／subject、完整剪枝前竞争组、完整桶、相同原始值、异值不跨越、资源身份均保留。后续版本自 #73 起在合并后分配。状态、属性 selector、pseudo、ownership／结构、external、observation 仍不放宽；逻辑／物理混合和 shorthand 保持原屏障。

当时只利用已有相同 conditions 分组与 condition identity，不推理两个不同查询是否等价、蕴含或互斥，也不合并不同嵌套顺序。被共享的声明始终在同一条件下同时启用／停用，是本切片的局部证明；最终 condition 排序、orderSlot 身份与 fallback 决策不变。上述例子从三条变成 1px `(1,1)` 和 2px `(3,3)`，来源仍汇总。它会改变带条件输入的 class／scope 映射；原 wrapped 不合并测试已按授权拆成同链正例、不同链及状态／结构等负例。本切片只移除纯 occurrence 中 conditions 必须为空的限制，竞争组仍逐字段比较完整有序链；不新增缓存、模型或最终输出去重阶段。

实现复用现有载体验证条件成立／不成立、不同 query／链顺序隔离、嵌套条件、importance／layer、混合 selector-list 桶、别名／shorthand 屏障、原始来源／map、模块插入顺序和编辑失败／恢复。不得以去掉条件判断代替这些证明和验证，也不扩大 query grammar 或增加公共 API。


本项完整 `verify` **2537** 项（Compiler 1991／React 49／Vite 163／Testing 334）及 lint／build／types 通过，定向初测 159 项通过。feature-red 日志保留 9 项预期行为失败及 1 项测试本身误读嵌套 scope 的失败；后者已改为有真实独立 scope 的派生目标屏障，未修改产品逻辑兜底测试。原子化 compatibility 使用相同复用条件；preserved 输出不进入复用，失败更新／恢复保持原事务路径。浏览器执行范围与结果见当前计划，证据在 `artifacts/conditional-atom-reuse/`。

`white-space` 按 [CSS Text 的简写定义](https://drafts.csswg.org/css-text-4/#white-space-property)登记 `white-space-collapse`、`text-wrap-mode`、`white-space-trim` 三个写入；`text-wrap` 写入 `text-wrap-mode` 和 `text-wrap-style`。两者只部分重叠：同强度时后写者决定换行，但空白折叠与换行风格不能一起被剪掉。复用已有 effect 排序，不展开声明，也不推断浏览器对 `white-space-trim` 的支持。

## CSS 能力接入清单与策略归属（2026-11-01）

本轮按 owner 授权梳理现有接入路径，以 `opacity`（独立 longhand）、`margin-left`／`margin-inline-start`（方向 longhand）、`border-width`（shorthand）为代表。以下是维护当前编译器的接入清单，不是公共注册 API，也不授权新的 CSS 语义。新属性的规范依据应在实际扩展时核实；本轮没有扩展属性或值域。

### 从解析到输出的职责

| 阶段／权威入口 | 负责什么 | 新属性通常要做什么／不需要做什么 |
| --- | --- | --- |
| `infrastructure/postcss-stylesheet-parser.ts`、`domain/parsed-stylesheet.ts` | 解析声明、selector 节点、来源、条件与 layer | 普通声明沿用现有结构，不按每个属性新增 parser 分支；只有语法／资源形状改变才另行设计 |
| `domain/property-effects.ts` | 已登记性、确定写入／reset effects、custom-property 与 unknown 区分 | 独立属性加入独立列表；shorthand 登记完整 effects，所属 longhand 自动登记；先检查是否已由 family 覆盖，避免双重登记 |
| `domain/property-write-relation.ts`、`domain/module-order-policy.ts` | 前者查询已登记写入的交集与潜在逻辑／物理映射；后者决定固定顺序与复用屏障 | `margin-left` 与 `margin-inline-start` 可能映射到同一侧，但没有共同的已登记写入名，不能据此剪枝。未登记返回未知，排序仍按旧策略为同名未知项记账 |
| `domain/box-shorthand-values.ts`、`domain/expand-safe-box.ts` | 前者决定分量能否完整分配，后者决定是否替换（含别名／跨 scope 隔离） | 仅在批准安全展开时添加策略并验证完整 effects；认识 shorthand 不自动展开。复杂值沿用原处理，不添加通用值校验 |
| `application/selector-admission.ts`、`domain/validate-declarations.ts`、`validate-logical-physical-conflicts.ts` | selector 形态、重复声明和既有 GSS1206 准入保护 | 不为新增独立属性自动拓宽 selector 形态；同属性同 importance 重复仍 GSS1204；GSS1206 白名单是单独契约，不从排序 aliases 自动生成 |
| `domain/resolve-target-declarations.ts`、各关系 planner、`module-local-atom-ranks.ts` | 确定 effect 胜出、结构／状态关系证明和有界准入 | 现有算法消费 effects；不能把新 effect 登记当成新增关系证明，background 特例保持独立 |
| `domain/fixed-module-ranks.ts`、`order-occurrences.ts`、`rule-order-planner.ts` | 剪枝前竞争组、局部 rank／输出位置、完整桶复用 | 默认使用现有算法；新增属性不能自行省略 orderSlot 或越过复用屏障 |
| `application/compatibility-analysis.ts`、`module-contribution.ts`、`preserved-contribution.ts` | 转换形状／资源／importance 检查、诊断次序和整模块 fallback | 继续检查转换是否改变属性或丢失资源；unknown 的 effect 登记会改变原 fallback 行为，属于能力变化，不是无影响补表 |
| 专用 emitter、`readable-name.ts`、`finalize-snapshot.ts`、`css-source-map.ts` | 已规划身份、scope membership、资源编码、来源汇总、排序与 map | 常规属性不新增 emitter／命名分支；修改身份、资源或输出形状时才核对此层，保留全部 origins 与确定的 map 主来源 |

实际编排由 `module-contribution.ts` 决定：解析／资源重写后，仅在既定已知 effect、非 compatibility／external 等条件下进入静态 padding 处理，并在 pure ownership 子集考虑安全展开；随后进行 selector、声明／逻辑物理检查、关系规划、compatibility 分析及 unknown fallback 选择，最后输出。诊断可能在 fallback 之前返回，不能把此表误读成任意调换阶段的许可。

`classifyPropertyEffect`／`isRegisteredPropertyEffect` 才回答“是否登记”。`effectsOfProperty` 对未知名称返回 `[property]` 是效果计算的保守回退，**不能以其返回非空为准入依据**。

### 三类接入示例

- **opacity**：独立列表给出单 effect，`.a{opacity:0.5}.b{opacity:0.7}` 由通用规则规划两个版本；无需修改方向表、box 展开或 emitter。要支持另一个独立属性，先确认它没有隐含 reset／别名，再使用相同接入路径；不因此扩展状态组合准入。
- **margin-left**：物理／逻辑 effects 分别登记，方向策略给出潜在别名与逻辑先／物理后的顺序；`.a{margin-inline-start:1px;margin-left:2px}` 在既有 pure ownership 范围可处理。潜在别名仍各自保留，不能互相当成确定覆盖删除。对应状态／preserved 组合是否拒绝仍看原 GSS1206 规则。
- **border-width**：family 的四侧 effects 使其可参与覆盖；只有已批准的隔离同规则静态 px／零与物理侧竞争时才安全展开。`.a{border-width:1px 2px;border-left-width:9px}` 保留四侧写入及来源；认识该 family 不代表可处理关键词、复杂值或更宽跨 scope 展开。普通 shorthand 如 `margin:var(--space)` 继续保留原声明路径。

### 重复项与保留项的处理结论

| 具体位置 | 核对结论 | 本轮处理 |
| --- | --- | --- |
| GSS1206 表的 18 个逻辑名称 | 每族每轴的 shorthand／start／end 重复相同物理列表；消费方仍排序逻辑 key，并按物理数组顺序选首条诊断 | 集中为三族 × 两轴的生成定义，同轴共享列表，保留原名称集合、值顺序和诊断行为 |
| GSS1206 表与 property-write-relation 方向族 | 前者是历史有限准入白名单，后者覆盖更宽的潜在别名与 writing-mode 竞争；两者范围不同 | 保持分离。直接使用 overlap 替代白名单会扩大拒绝范围，不能作为重构实施 |
| effects family、directions、boxExpansions 都出现 margin／border 等名字 | 分别表达确定 effects、潜在方向竞争、已证明的值分配，是不同事实 | 保持职责分离；不建一个自动派生所有能力的 registry |
| `supportsCurrentSubjectRanks` 与通用 rank planner | 检查绑定到目标的完整竞争写入；通过后由固定模块排序处理。external target 可能跨 anchor 匹配，须在模块内检查 | #68 已移除按背景色和状态名设置的例外。属性简写、潜在别名与真实多节点关系不由同节点准入放行 |
| 各 planner 都消费 effects 并选择胜出 | ownership／结构／状态的目标、强度与共存证明不同 | 本轮未发现可直接合并的相同决策；不以循环形似为由建立通用 planner |

特别注意 background：`.a:hover{background-color:red}.a:focus{background-color:blue}` 的有界排序资格来自该准入策略；同一模块增加写入 background-color effect 的 opaque shorthand／external 竞争者时，必须重新核对整个竞争闭包。先剪枝再检查会遗漏竞争者；把 color 等其他属性加入特例属于能力决策。

### 交付前的可执行检查

1. 在修改前写明新增的是 effect 知识、方向排序、上下文准入、展开还是复用；确认此前 atomic／preserved／error 行为和 owner 授权范围。附规范依据与独立字面结果，而非只从实现生成预期。
2. 列出需要改的上表入口及无需改的入口。独立属性通常只改 effect 登记和现有回归；方向关系另核对 property-write-relation，排序政策看 module-order-policy；展开另核对 boxExpansions；涉及准入必须显式检查失败路径，不能只补一个名称。
3. 在现有 `property-effects`／`four-property-effects` 验证完整写入与 reset；在 `logical-physical-order`、`fixed-module-ranks`／`fixed-module-rank-reuse` 验证正反覆盖、同权顺序、别名与桶屏障；关系准入使用 `module-local-atom-ranks` 等现有载体。
4. 按改动核对 `compatibility-targets`、`compiler-session`／`session-convergence`、`css-source-map`／`stylesheet-assets`：unknown／兼容性 fallback、失败保留／恢复、模块插入顺序、原始来源与资源身份。未展开值和 preserved 负例不能被正例替代。
5. 实际行为变更运行受影响的既有浏览器入口，保留 authored-native／明确 GSS 预期、精确图像和负对照。纯等价内部整理可使用完整输出前后对照及现有回归，说明未重跑的 gate；提交通过的切片并更新设计、进度和接续入口。

本轮验证：完整 verify 2537 项及 lint／build／types 通过；原表与新表经 validator 的 7344 组输入（18 逻辑名称 × 17 物理／无关名称 × 3 形态 × 2 allowPureLonghands × 2 顺序 × 2 同／分规则）逐诊断对象一致，另有 14 次公共 replace／finalize／schema 完整对照，包括代表属性、失败快照与两种 compatibility 设置。证据在 `artifacts/css-capability-workflow/`。该比较证明本次列举范围的等价，不是新 CSS 支持证明；未增加浏览器矩阵或重跑浏览器。本轮接入清单和有证据的重复项处理已完成，剩余不同职责保持独立。

## 宿主兼容转换对排序的约束（2026-11-02 核对）

逻辑先／物理后规则不仅依赖输出顺序，还依赖比较双方的原生 specificity 保持可比较。已复现：`.a { margin-inline-start: 1px; margin-left: 2px }` 的 GSS 原子输出在 LTR 得 2px，面向旧 Safari 的 Lightning CSS 后处理给逻辑 atom 增加方向 selector 后得 1px；Rsbuild 正式主链生产输出也复现。直接处理 authored CSS 同样得 1px，故不能假定 preserved 可修复。详情、反例与版本见 [宿主后置兼容核对](ARCHITECTURE-DIRECTION.md#宿主后置兼容转换的语义核对2026-11-02)。

这是后处理改变排序前提的证据，不是改变物理后发规则的授权。当前未新增 targets 配置，未删除 compatibility 检查／fallback。不同属性名触发整模块 preserved 的现行规则在本轮 flex／align／复用样本中尚未找到必要性反例，但该有限结果不覆盖所有生成属性冲突、关系语义或旧引擎。后续改动须分别论证 selector/shape 保护与 property-name fallback，不把二者合并为“兼容性开关”。

2026-11-02 后续方案核对：宿主现有排除 logical lowering 的能力可以保留 GSS 原 selector 和逻辑声明；where 修补、重复 class、仅排除 DirSelector 均不能作为保持既定语义的通用方案。推荐候选及旧浏览器支持代价、主构建 CSS 资产隔离证据见 [方案对比](ARCHITECTURE-DIRECTION.md#宿主-selector-权重问题的方案对比2026-11-02仅建议)。尚未改变排序、fallback 或宿主配置；分包后的原生 cascade 顺序仍须验证，不得用附加权重掩盖问题。


2026-11-02 owner 已批准并实现内部 GSS CSS 局部隔离：只排除 GSS loader／minimizer 的 logicalProperties 降级，让浏览器原生处理方向；普通 CSS 与 Compiler fallback 不变，不新增 targets。共享 CSS 分包后的 stylesheet 顺序通过宿主 HTML hook 恢复，不能增加 selector 权重。双入口生产及默认 HMR 的同节点竞争反例通过；实施范围和证据见 [隔离实施](ARCHITECTURE-DIRECTION.md#gss-css-局部隔离实施2026-11-02)。这解决已复现的宿主 specificity 反例，不是删除 compatibility 保护或扩大语义准入的授权。
