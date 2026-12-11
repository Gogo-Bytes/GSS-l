# 当前计划

## 当前阶段（V2 核心闭环与后续方向）

仓库已完成 **V2 架构重构（Milestones 1–4）** 与 **阶段一工程加固（[#72](https://github.com/Gogo-Bytes/GSS-l/issues/72)）**：工程基建整顿与死代码清理、无阻断 CSS 解析与自然选择器绑定、`Bucket + OrderSlot` 原子排序与跨文件去重引擎、`@gss-l/react` + `@gss-l/vite` 零运行时静态字符串内联闭环、核心解析器/适配器模块拆解、25 模块真实业务样式压测及 GitHub Actions CI（`.github/workflows/ci.yml`）。权威架构契约见 [ARCHITECTURE.md](ARCHITECTURE.md)。

后续里程碑（须经负责人明确启动后推进）：
- **阶段二（Milestone 5）**：基于 `unplugin` 或统一宿主核心层恢复并重写 Webpack / Rspack / Rsbuild 集成（当前 `integrations/{webpack,rspack,rsbuild,shared}` 已在 `pnpm-workspace.yaml` 冻结）。
- **阶段三**：对外开源试用与 `0.1.0-alpha` 打包/文档发布准备。

收到真实组件的层叠反例或构建问题时，先记录最小 `.gss`、实际使用的 React 路径、宿主版本和预期效果。能按 [ARCHITECTURE.md](ARCHITECTURE.md) 既有契约判断对错的缺陷，在现有测试载体中复现、修复并验证；若涉及系统方向或产品契约变更，带上反例交负责人决定。

## 明确不做的能力

- **纯零运行时字符串契约**：不生成逐文件 `.gss.d.ts` 类型补全，不提供运行时 `styles` 对象导航，也不支持 `styles[variant]` 动态计算属性访问（报错 `GSS2002`）。未知静态路径替换为空串 `""` 并输出非阻断终端警告 `GSS2001`。子组件直接接收普通 `string` 类名。
- 不保证跨模块类名在同一元素上的覆盖顺序（保留非阻断警告 `GSS2107`）。
- [`@keyframes` 保留作者名](ARCHITECTURE-DIRECTION.md#authored-animation-names)，跨文件同名不指定赢家。

性能评估（[#35](https://github.com/Gogo-Bytes/GSS-l/issues/35)）及 Vue 接入（[#37](https://github.com/Gogo-Bytes/GSS-l/issues/37)）仍按负责人指令恢复；包发布、创建 Release 或打标签须负责人明确请求。
