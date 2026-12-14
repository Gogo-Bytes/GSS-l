# GSS 支持范围与验证记录

GSS-l 当前处于未发布的 **V2 架构基线**（[V2 架构说明](ARCHITECTURE.md)）。全仓 12 个工作区包均已活跃，覆盖 `@gss-l/compiler`（零阻断全量合法 CSS 原子化与跨文件复用）、`@gss-l/react`（构建期零运行时静态路径字符串折叠）以及基于 `@gss-l/integration-preparation` 共享宿主核心层构建的四大宿主插件：`@gss-l/vite`、`@gss-l/webpack`、`@gss-l/rspack` 与 `@gss-l/rsbuild`（生产模式统一零运行时擦除）。历史架构演进背景见[架构方向](ARCHITECTURE-DIRECTION.md)与[属性排序设计](PROPERTY-ORDER-DESIGN.md)。

## V2 核心契约概览

- **零阻断合法 CSS 原子化与跨文件复用**：废除旧版白名单门卫错误（`GSS1101`、`GSS1105`、`GSS1204`、`GSS1205`、`GSS1206`）与整文件非原子化回退（`GSS1104`）。未登记属性、厂商前缀、未来新属性、共存等权重状态（`:hover` vs `:focus`）、跨 `all: unset` 重置与兼容展开序列全部通过 `Bucket + OrderSlot` 机制直接原子化并支持跨文件去重复用；仅真实 CSS 语法错误（`GSS1001`）、全局资源冲突（`GSS1301`）、工程路径／哈希冲突／非法兼容目标（`GSS1401`–`GSS1403`）与非法显式资产绑定（`GSS1501`）拒绝提交。
- **自然选择器与 `:global` 语义**：`.class` 默认本地作用域路径；裸标签／属性／伪类（如 `.card p`、`.card > ul > li:first-child`）无需包裹 `:global()`；`:global(.cls)` 仅用于引用外部全局类名；不含本地类的纯全局规则（如 `body`、`*, *::before`、`:root`）原样作为全局样式输出。
- **零配置条件与层叠层**支持 `@media`、`@supports`、`@container`、具名和匿名 `@layer`。同类媒体或容器查询默认先排简单断点（`max-width` 降序、`min-width` 升序），再排复杂查询。[条件排序](PROPERTY-ORDER-DESIGN.md#responsive-condition-order)支持通过 `config.conditions` 指定顺序，具名层顺序可通过 `config.layers` 指定。
- **匿名层和原生作用域**支持在匿名层中正常导出本地类，输出保留各自独立的匿名块。`@scope (.panel) to (.stop)` 的根和边界使用 `styles.panel`、`styles.stop` 中的本地标记，内部的 `.card` 使用 `styles.card`。详见[复用边界](PROPERTY-ORDER-DESIGN.md#layer-and-scope-identity)。
- **纯零运行时构建期替换**：`styles.card.title`、`styles['card-header']` 与不可变别名在编译期直接折叠为类名字符串字面量，生产包 `.gss` 运行时对象体积为 0；未知静态路径替换为空串 `""` 并打终端警告 `GSS2001`，动态下标（`styles[key]`）或裸对象逃逸报错 `GSS2002`，跨模块同元素组合保留警告 `GSS2107`。

## 已复现的样式差异

同一文件先写 `.card { color: red }`，再写 `[data-x] { color: blue }`，带 `styles.card` 和 `data-x` 的元素在 Chromium 中显示红色。全局规则在原子规则之前输出，原生同权重的后写蓝色未胜出。

若在全局规则后再写 `.other { color: red }`，两个带 `data-x` 的元素应分别为蓝、红。当前两个局部类共享同一个颜色原子，移动全局规则也无法同时得到这两个结果。此处的排序和复用策略仍待负责人决定。

## 怎样读验证记录

记录只证明指定提交和场景。`corepack pnpm verify` 不含浏览器验收；一次 Chromium 专项通过也不代表其他引擎、宿主或整个测试集通过。

| 产品提交 | 已有证据 | 没有证明什么 |
| --- | --- | --- |
| `9e379ef` | macOS 通过 `pnpm verify`（63 文件、2,838 项测试）。Chromium 通过 `browser:check`、`playground:check`，并在 React + Vite 7.3.6 生产构建中验证匿名层、本地作用域和两者组合的颜色。具名层和标签根对照保持一致。Chromium、Firefox、WebKit 通过原子排序验收，每个引擎完成 162 对精确图像比较。 | 匿名层及 `@scope` 新增浏览器对照只在 Chromium 运行。全局与局部规则的同权重竞争仍可复现。未重跑 Article 或 Task-board。 |
| `841cfd8`（验收脚本 `c346684`） | macOS 和 Linux 均通过 `pnpm verify`（63 文件、2,831 项测试）。Chromium 通过 `browser:check`、`playground:check` 及六组 React + Vite 生产构建对照。交换模块顺序后，按钮和响应式卡片颜色与原生 CSS 一致。Chromium、Firefox、WebKit 均通过原子排序验收，每个引擎完成 162 对精确图像比较和 6 个外部选择器场景。 | 六组生产构建对照只覆盖 Vite 7.3.6。三引擎验收范围限于原子排序，未重跑 Article 或 Task-board。 |
| `63656f2` | 全仓 `pnpm verify`（54 文件 / 2,786 项单测）、`browser:check`（133 样例 / 1,304 对比 / 38 负向对照）、`playground:check`、三引擎（Chromium 145 / Firefox 146 / WebKit 26）`article:check` 与 `task-board:check` 全量通过（0 条 preserved 规则，生产包 `.$class` 检索为 0）。 | 未覆盖已冻结的 Webpack / Rspack / Rsbuild 宿主与未排期的性能基准。 |
| `96c1328` | Chromium 专项分别核对了[声明竞争](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513134725)、[裸标签后代与显式 global](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513170695)、[逻辑边框的 LTR / RTL 行为](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513381019)。 | 历史 V1 专项记录，不代表后续提交。 |

React 更新与诊断定位的既有证据分别见[更新核查](REACT-UPDATE-REVIEW.md)、[诊断核查](DIAGNOSTIC-LOCATION-REVIEW.md)。按变更范围从[验证入口](VALIDATION-EVIDENCE.md)选择检查，不把缺少证据当成新缺陷。

## 本机交接与证据恢复

旧 worktree、stash 和本机验收产物的原始位置见[恢复记录](VALIDATION-EVIDENCE.md#本机交接与证据恢复)。恢复到隔离位置，不覆盖当前源码；本机产物不保证在其他机器可用。历史状态可从 Git 追溯，不恢复为执行队列。当前工作入口见 [NEXT-STAGE](NEXT-STAGE.md)。
