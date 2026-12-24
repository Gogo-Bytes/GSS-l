# 当前计划

## 当前阶段（V2 四宿主闭环与后续方向）

仓库已完成 **V2 架构重构（Milestones 1–5）** 与 **阶段一工程加固（[#72](https://github.com/Gogo-Bytes/GSS-l/issues/72)）**：
- CSS 原子化与 `Bucket + OrderSlot` 跨文件去重引擎（`@gss-l/compiler`）；
- 构建期零运行时静态字符串折叠（`@gss-l/react`）；
- 基于 `@gss-l/integration-preparation` 共享宿主核心层统一的四大构建工具闭环（`@gss-l/vite`、`@gss-l/webpack`、`@gss-l/rspack`、`@gss-l/rsbuild`）；
- 25 样式表设计系统压测与 GitHub Actions CI（`.github/workflows/ci.yml`）。

[模块内分级与跨媒体保序 #73](https://github.com/Gogo-Bytes/GSS-l/issues/73) 已实施。默认 rank 1，合并后分级，[三类查询 #85](https://github.com/Gogo-Bytes/GSS-l/issues/85) 统一保留未配置条件下的同级竞争顺序，相邻原子复用查询包装。[同名资源 #86](https://github.com/Gogo-Bytes/GSS-l/issues/86) 沿用三类查询的模块内保序规则。显式配置冲突仍保留为[设计选项](PROPERTY-ORDER-DESIGN.md#rank-plan)。

[未支持的 @ 规则 #76](https://github.com/Gogo-Bytes/GSS-l/issues/76) 按 [CSS 编译边界](ARCHITECTURE.md#css-admission) 报错。后续按实际用例逐项补齐支持。

权威架构契约见 [ARCHITECTURE.md](ARCHITECTURE.md)。

后续里程碑（须经负责人明确启动后推进）：
- **阶段三**：对外开源试用与 `0.1.0-alpha` 打包、导出校验与面向用户的文档准备。

收到真实组件的层叠反例或构建问题时，先记录最小 `.gss`、实际使用的 React 路径、宿主版本和预期效果。能按 [ARCHITECTURE.md](ARCHITECTURE.md) 既有契约判断对错的缺陷，在现有测试载体中复现、修复并验证；若涉及系统方向或产品契约变更，带上反例交负责人决定。

## 明确不做的能力

- **纯零运行时字符串契约**：不生成逐文件 `.gss.d.ts` 类型补全，不提供运行时 `styles` 对象导航，也不支持 `styles[variant]` 动态计算属性访问（报错 `GSS2002`）。未知静态路径替换为空串 `""` 并输出非阻断终端警告 `GSS2001`。子组件直接接收普通 `string` 类名。
- 不保证跨模块类名在同一元素上的覆盖顺序（保留非阻断警告 `GSS2107`）。
- 不自动改写动画名或字体家族名，也不靠文件顺序解决跨文件重名。[同名 `@keyframes`](ARCHITECTURE.md#keyframes-ownership) 和[同一家族的 `@font-face`](ARCHITECTURE.md#font-family-ownership) 分别只允许一个定义文件，跨文件引用不受限。

性能评估（[#35](https://github.com/Gogo-Bytes/GSS-l/issues/35)）及 Vue 接入（[#37](https://github.com/Gogo-Bytes/GSS-l/issues/37)）仍按负责人指令恢复；包发布、创建 Release 或打标签须负责人明确请求。
