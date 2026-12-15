# CSS 能力与边界盘点

## 用途

本文区分已交付能力、已知边界与待核对项，**不是补全 CSS 的任务队列**。当前实现基线为 `e04327b`；进度与下一项工作以 [当前计划](NEXT-STAGE.md) 为准。owner 已停止新增框架／验收场景，后续以现有实现一致性和真实缺陷为目标。

旧盘点中的“nth-* 仍 fail-closed”“需先建立 DOM 关系 IR”“隐式类型待决定”“继续选择更多框架”已被后续实现／决策替代，不再作为开发前提。

## 当前能力及不可外推的边界

| 领域 | 已交付 | 保留边界 |
| --- | --- | --- |
| Ownership | local class path、selector-list 分支身份、嵌套 normalization | 不是任意 compound/tag/ID/namespace selector 都准入；现有 path/schema 契约保留 |
| Native relations | 已准入的 descendant、`>`、`+`、`~` 关系及多关系组合 | GSS 不分析实际 DOM/sibling；仍有 predicate 位置与组合准入限制 |
| 语言与方向 | 本地节点的 `:lang()`（标识符或字符串列表）与 `:dir()`（单个标识符）保留原生参数，不导出参数名；继承、语言范围与方向由浏览器匹配 | 不降为 `[lang]`／`[dir]`；编译器保留标准语法，不为不支持语言列表的浏览器提供 polyfill。参见 [Selectors 4](https://www.w3.org/TR/selectors-4/#linguistic-pseudos)。 |
| Functional selectors | 有界 `:has()`、`:is()`、`:not()`、`:where()` 嵌套 local marker rewrite；显式 global 保持外部身份 | 不是通用 selector implication engine；不要把扩展 parser 等同于所有组合均正确 |
| Structural pseudos | 无参数结构状态、`nth-child`／`nth-last-child`／`nth-of-type`／`nth-last-of-type` native passthrough | 公式与运行时匹配交给浏览器；不进行 sibling-index 推理 |
| nth-of | local class identity marker、嵌套 filter、后续 list branch 与 explicit global 区分 | Browser fixture 是有限证据，不是所有公式／filter 的证明 |
| State／attributes／pseudo-elements | 注册状态及伪元素、有限 presence／equality attribute 条件 | 准确清单查 registry/parser；参数化 pseudo-elements、更广 attributes 与组合仍有边界 |
| Conditions／layers | 注册 media/supports/container、named layers 与有界 nesting | 未注册条件／layer 的 precedence 不保证；不承诺完整 CSS 条件推理 |
| Property effects | 显式 family/longhand/independent registry，包含近期 logical sizing/border、text-wrap、timeline、anchor、mask-border 扩展 | 登记不等于完整 value grammar；unknown effect 继续整 Module preserved 或按配置 error |
| Resources／assets | 有界 `@property`、`@keyframes`、font-face、URL binding、Vite asset delivery | 不是任意 at-rule/URL/function/resource 的通用实现 |
| React／宿主 | 编译期字符串语法糖、有限 alias、Vite 7/8；公开 aggregate stylesheet URL | 动态/未知路径保持 JS undefined；非 React 分析不进入 compiler |
| SSR／路由 | 已有 Declarative 和 React Router Framework 请求时渲染证据 | 仅报告中的版本／场景／Chromium；不推导其它框架、streaming 或任意 client/server graph |

准确源码入口：

- [selector parser](../compiler/src/infrastructure/postcss-stylesheet-parser.ts)、[模块贡献 marker emission](../compiler/src/application/module-contribution.ts)。
- [state registry](../compiler/src/domain/pseudo-state-capabilities.ts)、[pseudo-element registry](../compiler/src/domain/pseudo-element-capabilities.ts)。
- [property effects](../compiler/src/domain/property-effects.ts)、[统一属性排序策略](../compiler/src/domain/module-order-policy.ts)。
- [React Adapter](../adapters/react/src/index.ts)、[Vite Adapter](../integrations/vite/src/index.ts)。

已登记的原生伪类和伪元素按 ASCII 大小写匹配，包括函数内部的伪类。`.Card:HaS(> .Item:EmPtY)` 与小写关键字的写法生成相同的 selector、marker 和 scope 导出。解析只处理伪类／伪元素名称，保留 `.Card`、`.Item`、属性值以及 GSS 指令 `:global()` 各自的拼写语义。[Selectors 4 伪类](https://www.w3.org/TR/selectors-4/#pseudo-classes) · [伪元素](https://www.w3.org/TR/selectors-4/#pseudo-elements)

2026-11-13 owner 批准的属性存在判断已实现：`.button[disabled]` 与 `.group[data-ready] .leaf` 可按现有关系准入，空值和非空值均匹配，移除属性后不匹配。`[data-mode]` 与 `[data-mode=""]` 保持不同身份；#68 后，单一本地类上的多属性、属性加状态及无命名空间属性的其他标准运算符和 `i/s` 标志保留给浏览器匹配；并不为目标浏览器模拟未支持的匹配。在已准入的 `:is()`、`:not()`、`:where()` 选择器列表中也使用相同的属性语法；例如 `.button:is([data-mode^="warn" i], .flag)` 保留属性分支，只改写本地 `.flag`。这不扩展函数参与竞争时的排序证明。`:has(> [data-kind^="warn" i])` 与 `:global([data-kind~="ready" i])` 中的单个无命名空间属性也使用此语法：前者测试子元素、样式写在主体上；后者作为外部后代目标时，样式写在该后代上，不导出属性名。命名空间声明环境不在此范围。存在与等值条件可同时命中，不新增蕴含排序证明；具体冲突边界见[属性存在判断契约](ARCHITECTURE-DIRECTION.md#属性存在判断2026-11-13-owner-决定)。

## 本轮一致性核查：正确性，不是数量

本轮基于 `451dd5c` 核对以下入口，修复具体反例；不是全量 CSS 正确性证明：

1. **Property effects**：登记的 shorthand reset 是否完整，是否误把 shorthand 当 independent；logical/physical 重叠、重要性、source order 和 partial winner 是否保留既定契约。先看现有 `property-effects`、`four-property-effects`、`logical-physical-order` 回归。
2. **Selector marker**：已准入输入中的 local/global identity、嵌套 AST 遍历、列表分支与导出 scope 是否一致；原生关系与 specificity 是否在 lowering 中被错误改变。先看 `compiler-session`、`external-target`、`structural-relations` 及既有独立 oracle。

本轮结果：

- Registry：`mask` 补齐已登记 mask-border 的六个 reset-only effects；`corner-shape` 改为四个 physical corner longhands 的 shorthand，partial winner 与 importance 保留。MDN 的 [mask reset-only 列表](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/mask)／[corner-shape 构成](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/corner-shape) 为独立依据。
- `font` 和 `font-variant` 包含 `font-variant-emoji` 的重置；`animation-composition` 独立于 `animation`。两种书写顺序及 importance 由原有覆盖模型处理。Chromium、Firefox 和 WebKit 中 `animation: 1s linear none` 都保留先写的 `animation-composition: add`；本机 WebKit 未返回 `font-variant-emoji` 的计算值，字体重置由 Chromium、Firefox 验证。[CSS Fonts](https://drafts.csswg.org/css-fonts-4/#font-variant-prop)、[CSS Animations](https://drafts.csswg.org/css-animations-2/#animation-shorthand)
- CSSWG [view-timeline](https://drafts.csswg.org/scroll-animations-1/#view-timeline-shorthand) 明确包括 inset。[Compositing](https://drafts.csswg.org/compositing-1/#background-blend-mode) 规定的混合模式重置保留在注册表中。后续三引擎复核后，负责人决定[保留两条声明及顺序](PROPERTY-ORDER-DESIGN.md#possible-writes)，不再根据该重置删除混合模式。
- Marker／文本：所有 state suffix 共用 snapshot AST rewrite，修复 nth global compound、runtime-source 漏改、嵌套 global 遗留；移除 serialized CSS 空白正则和 JSON attribute 编码。只清理 AST formatting 字段，保留 quoted whitespace、CSS escape 与 escaped terminal identifier space。
- 复杂 `has`：已准入 residual 不再猜测 scalar specificity；每个观察分支保留完整原生 `:has(list)` 与零强度 witness，marker／source provenance 分离。修复 `div .local,.owned` 在 weaker-only 匹配时丢失 native type specificity，以及 planner 误报 GSS1205；简单已有 has 路径／准入 grammar 不变，不引入通用 specificity engine 或 DOM 推理。
- 统一排序已确认并实现：同原生上下文与 GSS 语义高度时，逻辑属性先发、物理属性后发；同属性 tie 仍保留 authored order。五族 box、size/minmax、border/radius、overflow/overscroll 的已登记 effects 共用 overlap／priority／reuse-barrier 定义。最终属性 key 为 priority／严格包含深度／名称，保持传递性；不把潜在别名作 definite effect 剪枝，不扩 GSS1206 准入。

原始输入、red/green 回归与独立 Chromium native/literal 对照保存在 `artifacts/core-consistency/2026-10-26-audit/`；当前排序契约见 [属性设计](PROPERTY-ORDER-DESIGN.md)。核查仍区分“可复现违约”“证据不足”“已接受边界”，不通过新增框架场景或无限添加 fixture 填满矩阵。

## 保留的能力边界（非当前开发目标）

### Values 与 declaration sequence

支持同一规则内相邻、同属性、同 importance 的声明回退组：例如 `display:block;display:flex` 作为一个完整有序原子输出，组内顺序和值均参与身份／复用。非相邻同级重复仍报 `GSS1204`；不同 importance 不组成同一组。资源、compatibility、整模块 preserved 及逐条来源遵循[回退组契约](PROPERTY-ORDER-DESIGN.md#相邻声明回退组owner-已批准)，不是一般 CSS 值合法性或浏览器支持度推理。

- value 多数 opaque；没有完整 `var()`／fallback／CSS-wide keyword／复杂函数的语义类型系统。
- compatibility transformer 的不可拆 sequence 只有有界 host-target 支持；更多 sequence/target 可能 preserved 或 fail-closed。
- 未知／future property 不能默认当作 singleton；不能通过放松 fallback 掩盖 effect 不完整。

属性登记使用解析出的完整名称。下划线可以作为 CSS 标识符的首字符，PostCSS 会把第一个 `_` 保存到声明的原始格式信息中。解析器在查询属性表之前恢复它。例如 `.a { color: blue; _color: red }` 在默认配置下触发 GSS1104，保留两条独立声明，最终仍呈蓝色。`_--brand` 同样是未知属性，不能定义变量 `--brand`。[CSS 标识符定义](https://www.w3.org/TR/css-syntax-3/#ident-start-code-point)

普通属性名仅将 ASCII 的 A–Z 转为小写，自定义属性名逐字保留。例如 `BACKGROUND-COLOR` 会命中 `background-color`，而 `bacKground-color` 含有开尔文符号 U+212A，应走未知属性的既定 fallback。若将整个名称按 Unicode 转小写，两条不同声明会被误判为重复。[CSS Syntax §8.1](https://www.w3.org/TR/css-syntax-3/#style-rules)

[#45](https://github.com/Gogo-Bytes/GSS-l/issues/45) 中的负值反例沿用[无效值决策](PROPERTY-ORDER-DESIGN.md)：已批准的静态负 px padding 过滤有明确适用范围；负 em padding、负 border-width 和非标准 `*color` 的浏览器差异保留为已知限制。文件头、规则间及块内的独立普通注释不参与编译，也不切断相邻声明回退组。编译器只忽略解析后的注释节点，不删字符串里的 `/* … */`，source map 仍指向含注释的原文。这不提供许可证注释透传：标有 `/*!`、`@license` 或 `@preserve` 的独立注释仍不支持；已有 inline source map 校验不变。

### Conditions、layers 与 at-rules

已准入的 at-rule 名称在嵌套处理前统一 ASCII 大小写，关键帧的 `from`、`to` 也按关键字匹配。`@KeYfRaMeS Spin` 输出 `@keyframes Spin`，不会改成 `spin` 或生成名。见[动画名与跨文件引用](ARCHITECTURE-DIRECTION.md#authored-animation-names)。层名、容器名和自定义属性名同样保留作者拼写，源码位置始终指向原文。[CSS 语法大小写规则](https://www.w3.org/TR/CSS2/syndata.html#characters) · [关键帧语法](https://www.w3.org/TR/css-animations-1/#keyframes)

关键帧选择器列表的每一项可以是 `from`、`to` 或数值介于 0% 与 100%（含端点）的单个 CSS 百分比 token。`.5%` 与 `0.5%` 指向同一时刻，`+50%` 与 `5e1%` 也都表示 50%。列表项两侧仅忽略 CSS 空白。`to` 后跟 U+00A0（不换行空格）不是终点关键字；与缺少百分号、超出范围或含有多余 token 的项一样，报 `GSS1101`，不把无效帧改成有效帧。[CSS Animations 关键帧选择器](https://www.w3.org/TR/css-animations-1/#keyframes) · [CSS 数值分词](https://www.w3.org/TR/css-syntax-3/#consume-a-numeric-token)

- condition precedence 依赖现有注册／配置，不是通用 implication 系统。
- anonymous／复杂 layer prelude、更多条件与 layer 交叉组合并非完整公共保证。
- `@page`、`@counter-style`、`@namespace`、`@scope`、更多 view-transition/custom at-rules 与全局 `@import` ordering 未纳入通用资源语义。

### Resources 与 assets

- 动画名不按模块隔离。关键帧注册名、条件／layer 组合、font descriptors 和资源冲突检查仍各有准入范围。
- `image-set("./icon.svg" 1x)` 和 `image-set(url("./icon.svg") 1x)` 引用同一图片。编译器按候选项的源码顺序收集 URL，两种写法共用转义解码、资源身份绑定和输出地址解析；`-webkit-image-set()` 的候选项也走同一流程。相对路径以声明所在样式表为基准，宿主在输出时给出部署地址。`url("./icon.svg"/**/)` 的尾注释不属于路径；`url("./ic/*note*/on.svg")` 中的 `/*note*/` 则是路径字符。`type("image/svg+xml")` 中的字符串是 MIME 类型，原样保留。[CSS Images §2.4](https://drafts.csswg.org/css-images-4/#image-set-notation)
- 复杂 cursor/mask/filter URL、worklet 等没有完整公共支持；URL escape／function nesting 不是通用重写器。

### Cascade 与 Adapter

- 同模块多 scope 排序已交付；native importance/specificity/layer 仍不可被 rank 覆盖，来源／观察绑定、partial winner 和 scope membership 不可丢失。
- 跨模块同节点优先级不支持；`GSS2107` 是非阻塞 warning，不由 class 顺序解决。
- 保守 rank 复用的连续同写入规则保留，方向屏障统一扩展到已建模 effects。统一 physical-priority 替代旧 Policy B 的 source-order tie；native strength 和语义高度仍优先，不开展性能扩展。
- React 的可变 alias、跨文件 scope/data-flow 推导和精确 IDE path completion 不在当前目标。
- class mapping 修改允许 reload/state reset；个别模板的 state-preserving HMR 不提升为通用保证。
- `.gss` 删除与恢复的 Vite 开发范围见[宿主清单](HOST-SUPPORT.md)。框架 SSR 的相对 base、server-only 图差异等限制见 [SSR 报告](FRAMEWORK-SSR-ACCEPTANCE.md)。

## 证据使用

本轮已有 browser oracle 125 fixtures／1267 comparisons／38 controls 与 Playground dev/preview 重跑通过；这些是现有 gate，不增加 fixture 数或验收矩阵。普通场景保留独立 native/literal 预期，GSS ownership 语义使用明确 GSS oracle，不用 compiler 输出自证。专项范围与历史失败见 [STATUS](STATUS.md)、[模板验收](VITE-TEMPLATE-ACCEPTANCE.md)、[Framework SSR 验收](FRAMEWORK-SSR-ACCEPTANCE.md)。

缺少某个语法／框架的覆盖不是自动 bug；扩大能力、公共 API／配置、作者体验、架构或 fallback 时仍需 owner 决策。
