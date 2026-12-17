# GSS-l 代码规范与工程品味

本规范面向当前技术栈（TypeScript ESM / pnpm Monorepo / PostCSS & Babel AST / Vite·Webpack·Rspack·Rsbuild / Vitest），参考 **Google TypeScript Style Guide**、**Total TypeScript** 与 **`@poteto/pstack`** 工程实践制定。能由工具检查的规则同步锁定在 [eslint.config.js](../eslint.config.js)、[.prettierrc.json](../.prettierrc.json) 与 [tsconfig.base.json](../tsconfig.base.json)。

## 1. 命名规范

| 类别 | 风格 | 规则与示例 |
| --- | --- | --- |
| 文件与目录 | `kebab-case` | `rule-order-planner.ts`、`ast-helpers.ts`（由 ESLint `unicorn/filename-case` 强制）；评审层面禁用 `utils.ts`、`helpers.ts` 等无边界命名。 |
| 类型 / 接口 / 类 | `PascalCase` | 不加 `I` / `T` 前缀（用 `CssParserPort`，不用 `ICssParserPort`）；非数组/元组不写复数（联合类型用 `Diagnostic`，不用 `Diagnostics`）。 |
| 泛型参数 | `T` / `T*` | 单参数用 `T`，多参数用语义化 `T` 前缀（`TNode`、`TResult`）。 |
| 变量 / 函数 / 属性 | `camelCase` | 缩写词作普通单词处理（`parseCssUrl`，不用 `parseCSSURL`）；禁用 `_foo` 私有前缀（`_` 仅用于未使用的占位参数）。 |
| 全局常量 | `UPPER_SNAKE_CASE` | 模块级不可变配置表或固定阈值（`MAX_RANK`、`PROPERTY_EFFECT_SHORTHANDS`）。 |
| 布尔变量 / 谓词 | `is` / `has` / `can` / `should` | 必须使用正向肯定命名（`isEnabled`，不用 `isNotDisabled`）。 |

- **函数声明**：模块顶层具名函数优先 `function name()`（支持提升且堆栈可读性更好），内联回调使用箭头函数；包公共导出函数必须显式标注返回类型。

## 2. 模块拆分与目录组织

- **入口精简**：包根 `index.ts` 只做参数校验、装配与重导出（建议 ≤ 150 行），不把业务逻辑、事件回调和状态闭包全塞进入口文件。
- **单文件与单函数粒度**：`src/` 生产代码单文件有效代码行上限 550（`max-lines: 550`）、单函数有效代码行上限 100（`max-lines-per-function: 100`）、圈复杂度上限 18（`complexity: 18`），均由 ESLint 强制拦截；同时禁止“一个 20 行纯函数建一个文件”的碎片化拆法——关联紧密的小型纯函数应并入所属领域模块。
- **类型就近放置（Colocation）**：仅局部使用的类型放在实现文件内或同级 `*.types.ts`；只有跨包公共契约才进入 `@gss-l/types` 或 `public-types.ts`。
- **编译器分层边界**：`compiler/src/domain/` 保持纯函数与框架无关，严禁引入 `../application/**`、`../infrastructure/**`、`node:*`、`postcss`、`lightningcss` 或 `react`（由 ESLint 强制拦截）。

## 3. 控制流、设计模式与格式细节

- **早返回（Early Return）**：先处理异常/边界并 `return`，保持主路径扁平；`src/` 生产代码最大嵌套深度不超过 4 层（`max-depth: 4`），禁止冗余 `else`（`no-else-return`）。
- **强制大括号与严格相等**：所有 `if` / `for` / `while` 必须带 `{}`（`curly`），禁止无括号单行条件语句；一律使用 `===` / `!==`（`eqeqeq`）。
- **表驱动优于分支链**：属性分类、诊断构造、语法变体映射优先使用 `Record` / `Map` 查找表，避免冗长的 `if / else if` 或 `switch`。
- **结构化诊断优于异常控制流**：可预期的用户输入错误（`GSS1xxx` / `GSS2xxx`）返回诊断对象，不用 `throw / catch` 驱动业务分支。
- **格式与模块语法**：2 空格缩进、单引号、分号、无尾随逗号、行宽 100（`.prettierrc.json`）；开启 `verbatimModuleSyntax`，纯类型一律使用 `import type` / `export type`。

## 4. 不造轮子清单

| 能力 | 指定库 / 机制 | 禁止事项 |
| --- | --- | --- |
| CSS 词法 / 嵌套 / 权重 / 降级 | `postcss`、`postcss-selector-parser`、`@csstools/css-tokenizer`、`@csstools/selector-specificity`、`lightningcss` | 禁止手写正则切分 CSS 选择器、声明值或嵌套语法 |
| JS / JSX AST 与无损改写 | `@babel/parser`、`@babel/traverse`、`@babel/types`、`magic-string` | 禁止用正则或字符串拼接改写 TSX / JSX |
| SourceMap v3 | `@jridgewell/gen-mapping` | 禁止手拼 VLQ 编码 |
| 路径标准化 | `node:path` / `node:path/posix` | 禁止手写正则替换 `\\` 与相对路径 |

## 5. 注释与测试卫生

- **注释铁律（`Comment Sicko`）**：
  - 公共 API 使用简明 `/** ... */` TSDoc，**禁止重复 TS 已有类型**（不写 `@param {string}`）。
  - 实现内部禁止写解释“代码在做什么”的流水账注释（如 `// Stage 1: ...`、`// Check if ...`）或历史修改日记；仅允许解释 **non-obvious why**（浏览器差异、算法不变量、刻意保留的边界）。
- **测试规范**：
  - 缺陷回归必须并入同域现有 `*.test.ts`，禁止为单点微修新建几十行的碎片测试文件；
  - 测试外部契约与真实输出，不写只测内部实现或过度 mock 的脆弱测试。
