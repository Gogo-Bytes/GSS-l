# Compiler domain 设计入口

本目录实现框架无关的 V2 CSS 语义、本地路径绑定与 `Bucket + OrderSlot` 原子排序。整体架构与契约先读 [V2 架构说明](../../../docs/ARCHITECTURE.md)，属性展开、方向优先级与复用细节另读 [属性展开、原子排序与复用](../../../docs/PROPERTY-ORDER-DESIGN.md)。

基础设施层在展开嵌套前按 [CSS 编译边界](../../../docs/ARCHITECTURE.md#css-admission) 拒绝未支持的 @ 规则（`GSS1002`）和首尾含普通空格的字体名（`GSS1003`）。本层接收已识别的结构，未登记属性仍可原子化。无法证明互斥或胜者时通过 `orderSlot` 保留各自的 atom 和来源顺序，不因排序歧义拒绝编译（旧版 `GSS1101`/`GSS1204`/`GSS1205`/`GSS1206` 及整模块 `preserved` 回退 `GSS1104` 已废除）。

结构声明与兼容深路径共用已有关系原子。引用本地类的保留选择器参与[模块内排序](../../../docs/PROPERTY-ORDER-DESIGN.md#global-before-local)，纯全局规则仍单独输出。

下表描述现行实现。开发排序逻辑前先读[模块内分级设计](../../../docs/PROPERTY-ORDER-DESIGN.md#rank-plan)。每个声明原子默认 rank 1，安全合并后分级。未配置时，同模块内 `@media`、`@supports`、`@container` 和 `@scope` 的声明竞争按书写顺序处理，同槽可以保序就不升级。[同名动画和注册属性](../application/conditional-resources.ts)复用三种查询的分级逻辑，保留完整作用域和独立资源身份。[字体](../../../docs/ARCHITECTURE-DIRECTION.md#font-face-order)按家族名检查跨模块冲突，同文件内按源码顺序输出，不参与条件分级。相邻查询块的合并由输出阶段完成，不能反馈到原子身份或竞争关系。

| 工作 | 现有入口 | 必须区分的语义 |
| --- | --- | --- |
| CSS 词法、来源和资产引用 | [css-syntax.ts](css-syntax.ts)、[PostCSS 声明适配器](../infrastructure/postcss-declaration.ts) | 比较完整 token 的含义，输出保留原文，用 UTF-16 区间定位；静态 URL 的绑定键不等于最终 URL。见[词法与资产契约](../../../docs/ARCHITECTURE-DIRECTION.md#css-转义声明来源与静态-url)。 |
| 解析后的 selector 分支 | [parsed-stylesheet.ts](parsed-stylesheet.ts) | `ParsedSelectorNode` 绑定名称和条件。ownership 名称路径通过 `getOwnershipPath(nodes)` 按需派生，不存入规则、不缓存。展开前导 `:is()` 后的 `extraClassWeight` 仅补足[类权重](../../../docs/PROPERTY-ORDER-DESIGN.md#atomic-class-weight)，不增加路径节点或 DOM 条件。 |
| 规则形态判断 | [rule-classification.ts](rule-classification.ts) | 谓词可重叠，不等同准入或 DOM 匹配；冲突检查还需单独排除 external target／condition。 |
| Ownership 路径 | [ownership-path.ts](ownership-path.ts) | `getOwnershipPath` 从只读节点派生名称；实际 target／source 绑定独立。目标末节点相同，前缀按有序子序列匹配；声明胜出、关系规划、背景准入和逻辑／物理冲突校验使用同一规则。这是 scope 组合关系，不证明 DOM 祖先或结构 selector。 |
| 本地类引用 | [scope-exports.ts](../application/scope-exports.ts) | [同一模块中的本地类共享唯一标记](../../../docs/ARCHITECTURE.md#class-mark)。路径约束选择声明，不能据此否决真实 DOM 关系。 |
| 节点条件 | [parsed-stylesheet.ts](parsed-stylesheet.ts) | 条件身份包含实际路径、条件类型和参数。即使名字相同，属性与伪类也不能相互剪枝，例如 `[checked]` 与 `:checked`。等价匹配可剪枝，条件包含不影响排序。 |
| 条件与结构绑定 | [selector-bindings.ts](selector-bindings.ts) | 后代条件与结构关系共用完整绑定事实，先于各自的 effect 胜出筛选；原 rule 保留全部声明，绑定不保存可覆写的存活子集。ownership 前缀／尾部不是额外 DOM witness；结构入口要求真实运行时关系。planner 另建实例，不回写绑定；政策拒绝不等于无法绑定，尚非完整无优化输出。 |
| 关系规划编排 | [plan-module-relations.ts](plan-module-relations.ts) | descendant、结构和 pseudo 按绑定事实筛选声明；排序候选按原路径收集，candidate 与存活 instance 不能混用。 |
| 排序 occurrence 身份 | [order-occurrences.ts](order-occurrences.ts) | 声明对象、selector 分支和 target／source／observation 绑定共同标识 occurrence；它不是可复用 atom 的身份。收集保留剪枝前的声明及位置。 |
| 排序与剪枝依据 | [atomization-writes.ts](atomization-writes.ts)、[module-order-policy.ts](module-order-policy.ts) | [可能的重置和兼容别名](../../../docs/PROPERTY-ORDER-DESIGN.md#possible-writes)参与排序。纯路径与带条件的规则共用 [声明筛选](equivalent-write-winners.ts)，保留同规则内未展开简写的回退声明及需要浏览器裁决的 `background-blend-mode`。 |
| 属性写入与重置 | [property-effects.ts](property-effects.ts)、[box-shorthand-values.ts](box-shorthand-values.ts)、[expand-safe-box.ts](expand-safe-box.ts) | `boxValueSyntax` 分配具体值，`boxExpansions` 决定在当前规则能否替换；effect 登记不自动授权展开；shorthand 与 longhand 对同一 effect 的竞争按原生强度和声明顺序处理；安全展开与保留原声明各有边界；scroll 物理两族与五族逻辑轴展开均要求无其他潜在别名竞争；逻辑轴只写 start/end，方向映射交给浏览器。border-width 仅允许隔离的同规则静态非负 px／零与物理侧宽度竞争，其他 authored 宽度竞争、复杂值及 fallback 保留原路径；静态 em／rem 可用于原五族；静态百分比仅对 margin／padding／inset／scroll-padding 安全展开，负值过滤仍只针对已批准的 padding 路径。 |
| 覆盖与原生权重 | [resolve-target-declarations.ts](resolve-target-declarations.ts)、[选择器契约](../../../docs/PROPERTY-ORDER-DESIGN.md#native-selector-order) | 按 effect 判断部分胜出。保持原生权重和同权时的源码顺序，禁止按组合符、谓词数量或匹配范围提升排序。 |
| 模块内排序和复用 | [fixed-module-ranks.ts](fixed-module-ranks.ts)、[rule-order-planner.ts](rule-order-planner.ts) | rank 保留必要的竞争顺序和 scope membership；相同值不一定可跨竞争者复用。`atomRank` 在同属性内编号，`orderSlot` 保留潜在重叠族的输出投影；二者共同约束身份，最终排序不比较局部 rank。完整竞争组只有同一已登记物理单 effect longhand 时可复用合格连续同值桶；混合属性／逻辑别名／shorthand 及状态／结构屏障仍保留；完整有序条件链相同可共享，不能推理不同查询等价或重排嵌套；合并后的组按必要级差分配版本。 |
| 方向别名与优先级策略 | [module-order-policy.ts](module-order-policy.ts)、[property-write-relation.ts](property-write-relation.ts)、[validate-declarations.ts](validate-declarations.ts) | 逻辑／物理潜在重叠按固定方向策略（`all` < 逻辑属性 < 物理属性，同优先级简写先于长写）排序；含 `all: unset` 或非相邻重复覆盖的连通属性组进入 `orderedRules` 按源码槽位保序，独立属性使用首槽 `orderSlot = 1` 以最大化跨文件原子复用。 |

实施或修改这些决策时，在 [ARCHITECTURE.md](../../../docs/ARCHITECTURE.md) 与 [PROPERTY-ORDER-DESIGN.md](../../../docs/PROPERTY-ORDER-DESIGN.md) 中同步记录原因、适用范围、反例及验证。
