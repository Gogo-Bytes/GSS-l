# GSS 支持范围与验证记录

GSS-l 是未发布的 MVP。已验证的 Vite、Rspack、Rsbuild 和 webpack 版本、配置及限制见[宿主支持清单](HOST-SUPPORT.md)。Compiler 负责样式语义，React Adapter 转换静态 JSX 引用，宿主负责模块失效、CSS 与资源交付。选择器、排序和回退遵循[架构契约](ARCHITECTURE-DIRECTION.md)和[属性设计](PROPERTY-ORDER-DESIGN.md)。

## 怎样读验证记录

记录只证明指定提交和场景。`corepack pnpm verify` 不含浏览器验收；一次 Chromium 专项通过也不代表其他引擎、宿主或整个测试集通过。

| 产品提交 | 已有证据 | 没有证明什么 |
| --- | --- | --- |
| `96c1328` | Chromium 专项分别核对了[声明竞争](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513134725)、[裸标签后代与显式 global](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513170695)、[逻辑边框的 LTR / RTL 行为](https://github.com/Gogo-Bytes/GSS-l/issues/69#issuecomment-7513381019)。 | 三次核查不是全仓重验，不意味着支持所有声明或选择器。 |
| `eb47522` | 四宿主阶段收尾时的代码基线；具体宿主、场景与历史验证入口见[验证账本](HOST-SUPPORT.md#验证账本与恢复入口)。 | 不是后续提交的验证结果。 |

React 更新与诊断定位的既有证据分别见[更新核查](REACT-UPDATE-REVIEW.md)、[诊断核查](DIAGNOSTIC-LOCATION-REVIEW.md)。按变更范围从[验证入口](VALIDATION-EVIDENCE.md)选择检查，不把缺少证据当成新缺陷。

## 本机交接与证据恢复

旧 worktree、stash 和本机验收产物的原始位置见[恢复记录](VALIDATION-EVIDENCE.md#本机交接与证据恢复)。恢复到隔离位置，不覆盖当前源码；本机产物不保证在其他机器可用。历史状态可从 Git 追溯，不恢复为执行队列。当前工作入口见 [NEXT-STAGE](NEXT-STAGE.md)。
