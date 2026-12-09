# 当前计划

## 从哪里开始

以 [#69 核心 CSS 路线图](https://github.com/Gogo-Bytes/GSS-l/issues/69) 为入口。属性清单不是待修 Bug 清单。优先处理真实组件中的错编或构建阻断，其次是被拒绝的合法 CSS；已经能正确保留的声明，不为提高原子化率而改写。

收到反例时，先记录 `.gss`、实际使用的 React 路径、宿主版本和预期效果。能按现有契约判断对错，就在现有测试中复现、修复并验证；如果必须改变选择器绑定、层叠胜负或作者写法，带上能看出差别的例子交负责人决定。共性设计见 [#68](https://github.com/Gogo-Bytes/GSS-l/issues/68)。没有反例或新目标就停止，不扩大验证矩阵。

## 明确不做的能力

- 不保证跨模块类名在同一元素上的覆盖顺序，不解析 `styles[variant]` 动态路径，也不提供逐文件 scope 类型或拼写诊断。子组件可以接收类名字符串，不能从该字符串继续取子路径。见[架构契约](ARCHITECTURE-DIRECTION.md)及负责人决定（[#36](https://github.com/Gogo-Bytes/GSS-l/issues/36)、[#38](https://github.com/Gogo-Bytes/GSS-l/issues/38)、[#39](https://github.com/Gogo-Bytes/GSS-l/issues/39)）。
- [`@keyframes` 保留作者名](ARCHITECTURE-DIRECTION.md#authored-animation-names)，跨文件同名不指定赢家。

Firefox Article、性能评估及 Vue 接入须由负责人明确恢复。新宿主、演示项目、发布或打标签也不从路线图自动启动。现有宿主范围见[支持清单](HOST-SUPPORT.md)。
