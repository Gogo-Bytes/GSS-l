# GSS-l V2 架构与核心契约

## 一、 四条核心产品契约

1. **CSS 零阻断准入**
   - 合法标准 CSS 的编译准入目标为 100%。编译成功、导出可用、浏览器效果正确需要分别验证。当前已知边界见[支持范围](STATUS.md#css-coverage)。
   - 废除属性准入白名单、废除选择器形态卡口（`GSS1101`）、废除同强度多状态歧义阻断（`GSS1205`）与逻辑/物理属性混用阻断（`GSS1206`）。
2. **自然的作用域与 `:global` 边界**
   - 选择器中的 `.class` 默认视为本地作用域节点，构成静态路径（如 `.card .title` 对应 `styles.card.title`）；无条件前缀段按有序子序列参与编译期组合，不要求真实 DOM 祖先。
   - `:global(.cls)` 仅用于显式引用外部普通全局类名。
   - `@scope (.panel) to (.stop) { .card { … } }` 的根和边界均绑定本地标记，分别挂载 `styles.panel` 与 `styles.stop`。内部仍使用 `styles.card`。浏览器根据真实 DOM 判断作用域，`@scope` 不会自动增加路径前缀。外部根可以写成 `@scope (:global(.panel))`。
   - `.panel { @scope (&) { color: red } }` 用父选择器绑定作用域起点。直接写在作用域中的声明以零权重匹配作用域根。详见[嵌套和声明顺序](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)。
   - **裸标签与原生选择器免包装**：`.card p`、`.card > ul > li` 等无需手写 `:global()`，自动以本地锚点绑定并保留原生尾部选择器。
   - **锚点上的 `:has()`** 保留在原节点。`.card:has(> .flag) > p` 只在卡片有直接子元素 `styles.flag` 时命中段落。`.card:has(> .flag)::before` 由观察规则输出，普通伪元素路径不能再输出一条无条件规则。多组 `:has()` 必须全部成立，组内任一分支命中即可。见[动态切换对照](../tests/browser/current-condition-check.mjs)。
   - **纯全局规则直通**：不含任何本地 `.class` 的顶层规则（如 `body { margin: 0 }`、`* { box-sizing: border-box }`、`:root { --brand: #000 }`）作为全局样式直接保留输出。
   - **本地类优先**。同一模块内，纯全局规则先于本地原子规则输出。只有层叠需要比较输出顺序时，本地类才因此胜出。两类规则之间的源码先后不影响原子复用。详见[默认顺序与反例](PROPERTY-ORDER-DESIGN.md#global-before-local)。
3. **约定优于配置的 `@media` / `@supports` / `@container` / `@layer`**
   - 零配置开箱即用：编译器内置确定性默认顺序，无需在宿主配置中预先登记媒体查询或层名称。
   - 当前同级同类的 `@media` 或 `@container` 查询中，简单断点先输出，复杂条件后输出。详见[条件排序](PROPERTY-ORDER-DESIGN.md#responsive-condition-order)。[已确认的跨媒体目标](PROPERTY-ORDER-DESIGN.md#rank-plan)要求模块内平局按书写顺序裁决，尚未实施。
   - `GssCompilerConfig` 中的 `layers` 与 `conditions` 仅在用户有特定顺序偏好时提供可选覆盖。
   - 每个匿名 `@layer { … }` 都有独立的编译器内部名称，层内按通常方式原子化和导出，最终 CSS 保留匿名块。详见[层与作用域的复用边界](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)。
   - `@import` 保留为浏览器导入，按逻辑模块 ID 和模块内声明顺序排列。字符串及 `url()` 写法都参与宿主 URL 绑定。导入前声明的层顺序必须保留，详见[样式表头部](PROPERTY-ORDER-DESIGN.md#stylesheet-header)。
4. **Zero-Runtime 构建期静态字符串替换**
   - 构建期直接将静态作用域路径（`styles.card.title`、`styles['card-header']`、局部 `const` 静态别名及静态三元分支）原地折叠为最终类名字符串字面量。
   - 生产构建消除 `.gss` 的运行时嵌套 JS 对象（0 字节 JS 运行时开销）。
   - 未知静态路径替换为空字符串 `""` 并发出非阻断终端 Warning（`GSS2001`）；动态变量下标（`styles[dynamicKey]`）报编译期 Error（`GSS2002`）。

---

## 二、 单向五阶段编译器流水线

`@gss-l/compiler` 是框架与构建工具无关的纯内存单向编译流水线：

1. **Parse（单次无损解析）**：展开 CSS Nesting 并一次性解析选择器、声明回退组与全局资源（`@keyframes`、`@font-face`、`@property`），产出不可变 `StylesheetIR`。
2. **Bind（路径与模板绑定）**：区分纯全局规则与作用域规则，提取 Ownership 路径，并为带 DOM 条件、结构边或裸标签后代的规则构造参数化选择器模板。
3. **Order（属性分桶与冲突槽位图）**：默认属性顺序为 `all < 一级复合简写 < 二级简写 < 逻辑单属性 < 物理单属性/独立属性`。当前无竞争声明省略编号，最终比较时将缺失的 `orderSlot` 按 0 处理。模块内需要保序的本地原子具有明确的输出位置。纯全局规则不参与该分配。
4. **Optimize（等价优化）**：执行同路径确定性覆盖剪枝与安全静态盒属性展开。[可能互相覆盖的声明](PROPERTY-ORDER-DESIGN.md#possible-writes)参与排序，只有确定的写入才可用于剪枝。
5. **Emit & Session（规范身份、短名分配与快照）**：以唯一结构化规范身份分配确定性类名（生产模式 9 字符 `g` + 48-bit SHA-256 `base64url`，开发模式 `g-<prop>-<val>-<digest>`），汇总输出全局去重 CSS、SourceMap v3 与 Manifest。

**下一版排序目标（设计阶段）**。每个声明原子默认 rank 1。先检查所有可能竞争的写入，安全合并后再分级。同一模块内，跨媒体查询的同强度竞争保留作者顺序。模块独立规划，聚合时复用完整身份相同的原子。算法建议、反例和显式配置的未决边界见[模块内分级设计](PROPERTY-ORDER-DESIGN.md#rank-plan)。

[层序在编译时确定](PROPERTY-ORDER-DESIGN.md#static-layer-order)，条件内首次声明的层也参与登记。同层内没有其他保序约束时，[跨规则的 `all`](PROPERTY-ORDER-DESIGN.md#cross-rule-all) 默认先于具体属性输出，同一规则内的重置保留声明顺序。

跨文件共享必须保留实际输出的选择器权重。单节点选择器中 `.g` 与 `.g.g` 的声明即使相同，也需要不同的原子身份。不同组件生成相同权重、相同条件的等价规则时仍可共享。详见[权重与复用反例](PROPERTY-ORDER-DESIGN.md#atomic-class-weight)。
