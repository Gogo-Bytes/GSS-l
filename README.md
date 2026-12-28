# GSS-l

GSS-l 把 `.gss` 样式表编译成 CSS，让 React 组件按静态路径选类名：`styles.card.title` 是卡片标题的 class 字符串，可以直接传给 `className`。如果你想用联级写法组织组件样式，又不希望一个元素只因放进某张卡片就自动换样式，可以先试下面的 Playground。

**当前为未发布的 V2 零运行时架构基线。** 从源码即可试用 CSS 原子化编译、跨文件原子类复用和构建期字符串内联。已接入 Vite、Rspack、Rsbuild 与 webpack。[查看 V2 架构说明](docs/ARCHITECTURE.md)。

## 快速开始

准备 Git、Node.js 和 Corepack。仓库要求 Node.js ≥ 20.19.0，推荐使用已验证的 22.22.3；在仓库目录中由 Corepack 选择锁定的 pnpm 8.6.2。若 `pnpm` 不在 PATH，先运行 `corepack enable pnpm`，因为仓库脚本也会调用它。

```sh
git clone https://github.com/Gogo-Bytes/GSS-l.git
cd GSS-l
corepack pnpm install --frozen-lockfile
corepack pnpm playground
```

打开终端打印的本地地址。在「样式切换」场景里，卡片标题起初是红色；点击「切换选中态」变蓝，再点击「换一组样式」变绿。前一次点击改变 DOM 属性，后一次改用另一条样式路径。按 `Ctrl+C` 停止服务。

## 写一张卡片

下面是该场景的红／蓝两态，摘自 [Live.gss](examples/playground/Live.gss) 和 [LiveDemo.tsx](examples/playground/LiveDemo.tsx)，省略了第三种配色和页面控件。

`Live.gss`：

```css
.card { padding: 16px; background-color: white; }
.card .title { color: red; }
.card[data-active="yes"] .title { color: blue; }
```

```tsx
// Card.tsx，与 Live.gss 同目录
import { useState } from 'react';
import styles from './Live.gss';

function Title({ className }: { className: string }) {
  return <h2 className={className}>卡片标题</h2>;
}

export function Card() {
  const [active, setActive] = useState(false);
  return (
    <section className={styles.card} data-active={active ? 'yes' : 'no'}>
      <Title className={styles.card.title} />
      <button onClick={() => setActive(!active)}>切换选中态</button>
    </section>
  );
}
```

**先选路径，再判断 DOM 条件。** `styles.card.title` 选中 `.card .title` 的红色；这条纯路径规则不要求真实的卡片祖先。蓝色规则不同：浏览器还要找到带 `styles.card` 类名和 `data-active="yes"` 的真实祖先。切换状态时不必替换标题的 class。

如果再声明 `.title { font-weight: bold }`，`styles.card.title` 会组合浅层的粗体和深层的红色；单用 `styles.title` 只能取得浅层样式，即使这个标题恰好渲染在卡片里。`Title` 收到的是字符串，不是样式节点：需要标题类名就传 `styles.card.title`，不要先传 `styles.card` 再让子组件取 `.title`。[路径与 DOM 的设计说明](docs/ARCHITECTURE-DIRECTION.md#scope-path-selection)

深路径也会带上关系所需的标记。例如同时声明 `.form .field` 和 `.field:disabled ~ .label`，输入框只需 `styles.form.field`，标签使用 `styles.field.label`。输入框禁用且标签是它的后续兄弟时，标签规则才生效。

## 接入项目

- **React + Vite：** 在现有 Vite React 插件旁配置 `gss({ adapter: gssReact() })`。构建期静态内联会将 `styles.card.title`、`styles['card-header']` 及局部不可变别名直接替换为类名字符串，生产包零 `.gss` JS 运行时对象。包尚未发布，可在仓库内运行 `corepack pnpm vite-template:check` 与 `corepack pnpm framework-ssr:check` 验证模板与 SSR 接入。
- [Rspack](integrations/rspack/README.md) 和 [webpack](integrations/webpack/README.md) 使用 `gss({ adapter: react() })` 配合 `gssCssMinimizers`。[Rsbuild](integrations/rsbuild/README.md) 使用 `pluginGss({ adapter: react() })`，由插件接入 CSS 处理链。
- **TypeScript：** 消费项目直接声明开发依赖 `@gss-l/types`，在环境声明文件中添加 `/// <reference types="@gss-l/types/client" />`。已有 Vite 项目也可用 `@gss-l/vite/client`。`styles.xx.xx` 在用户侧纯作字符串使用，不生成逐文件 `.d.ts` 补全；未知静态路径在构建期替换为空串 `""` 并输出终端警告 `GSS2001`，动态计算属性（如 `styles[key]`）报错 `GSS2002`。

## 了解设计

| 想了解什么 | 从这里读起 |
| --- | --- |
| 整体 V2 架构与契约？ | [V2 架构文档](docs/ARCHITECTURE.md)：CSS 编译边界与原子化、自然选择器与 `:global` 语义、零配置 `@media` / `@layer` 排序与零运行时编译替换。 |
| 样式如何变成 CSS？ | [Compiler 设计入口](compiler/src/domain/README.md)：框架无关的核心绑定路径、处理声明；[排序与复用](docs/PROPERTY-ORDER-DESIGN.md)解释哪些声明可以共享 atom，哪些通过 `orderSlot` 保留顺序。 |
| 多个组件怎样共用 CSS 变量？ | 组件可以分别赋值和读取 `var(--tone)`。若用 `@property` 注册 `--tone`，只要有条件分支，就把该名字的全部注册放在一个 `.gss` 文件里，否则会报 `GSS1301`。[注册与赋值示例](docs/ARCHITECTURE.md#property-registration)。 |
| 多个组件怎样共用动画？ | [一个动画名只在一个 `.gss` 文件里定义，任意文件都可以引用](docs/ARCHITECTURE.md#keyframes-ownership)。跨文件重复定义会报 `GSS1301`，即使内容相同。`@keyframes fade` 仍叫 `fade`，帧内声明不拆成类；相同的 `animation` 或 `animation-name` 声明可以共享原子类。 |
| 多个组件怎样共用字体？ | [一个字体家族的所有 `@font-face` 写在同一个 `.gss` 文件里](docs/ARCHITECTURE.md#font-family-ownership)。即使字重、字符范围不同或内容完全相同，跨文件定义也会报 `GSS1301`。各组件照常用 `font-family` 或 `font` 引用。字体名首尾有空格会报 `GSS1003`，名称中间的空格不受影响。 |
| 哪些 CSS 能写？ | [CSS 支持范围](docs/STATUS.md#css-coverage)中，`.class` 默认本地作用域路径，`.card p` 等裸标签／属性无需 `:global()`，`:global(.ext)` 仅用于转义外部类名，纯全局规则（如 `body {}`、`:root {}`）原样透传；未登记属性可直接原子化和复用。未支持的 @ 规则报 `GSS1002`。 |
| JSX 为什么能直接传字符串？ | [V2 零运行时转换契约](docs/ARCHITECTURE.md)：`@gss-l/react` 在编译期将静态路径折叠为字符串字面量，跨组件直接作为普通 `string` 传递，不支持 `styles[variant]` 动态选路径（`GSS2002`）。 |
| 生成的 CSS 如何加载？ | [Vite 宿主集成](integrations/vite/src/index.ts)：开发态 HMR 与生产态单 CSS 资源提取、资源 URL 绑定由宿主处理。开发与生产类名不同，SSR 与客户端应使用一致的命名模式。 |

匿名层和 `@layer 组件` 内的类都可以通过 `styles.card` 使用。`@scope (.panel) to (.stop)` 的根与边界分别用 `styles.panel`、`styles.stop`，外部类名用 `:global()`。支持 `.panel { @scope (&) { color: red } }`。使用 `@import` 或 SVG 命名空间时，请先查看 [CSS 处理边界](docs/STATUS.md#css-coverage)。

同一份 `.gss` 中，纯全局规则先输出，本地原子规则后输出。例如 `.card { color: red }` 和 `[data-x] { color: blue }` 同时命中时，无论哪条写在前面，带 `styles.card` 和 `data-x` 的元素都显示红色。更高的选择器权重、`!important` 和层叠层仍然生效。详见[全局规则与本地类的默认顺序](docs/PROPERTY-ORDER-DESIGN.md#global-before-local)。

同一模块的多个类名可以组合。不保证同一元素上不同 GSS 模块之间的覆盖顺序。更多完整页面可用 `corepack pnpm task-board` 或 `corepack pnpm article` 启动。

## 反馈与贡献

[GitHub Issues](https://github.com/Gogo-Bytes/GSS-l/issues) 跟踪缺陷和后续工作。报告样式问题时，请附上最小 `.gss`、实际使用的 JSX 路径、宿主与版本，以及期望和实际效果。

修改代码前阅读[仓库协作规范](AGENTS.md)。`corepack pnpm verify` 运行 lint、构建、单元测试与类型检查，**不含浏览器验收**；浏览器与模板验收脚本见 [package.json](package.json) 与 [STATUS](docs/STATUS.md)。
