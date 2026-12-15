# 浏览器能给 GSS 哪些 shorthand 事实？

结论：用浏览器离线审计属性写入集合，不在用户构建时启动浏览器。具体值能否改写为长手是另一个问题，不能从集合自动推出。生产编译器读取随包交付的静态写入表；这不改变具体值的展开契约。

## 不用写 CSS 解析器就能复现

在浏览器控制台执行（声明值，而非绑定到某个页面后的计算值）：

```js
function declaredLonghands(property, value) {
  const style = document.createElement('i').style;
  style.setProperty(property, value);
  return Array.from(style, name => [name, style.getPropertyValue(name)]);
}
```

本机 Chromium 145.0.7632.6 上，[CSSOM](https://drafts.csswg.org/cssom/#the-cssstyledeclaration-interface) 与 [CDP 的 `CSS.getLonghandProperties`](https://chromedevtools.github.io/devtools-protocol/tot/CSS/#method-getLonghandProperties) 对 `margin:1px 2px` 均给出四侧 1/2/1/2 px；对 `white-space:pre` 给出 `white-space-collapse:preserve`、`text-wrap-mode:nowrap`；对 `border:1px solid red` 返回 17 项，包括五个 `border-image-*` 的隐式重置。这些观测可以在不读取 GSS 登记表的情况下发现漏项，但它们只代表该浏览器版本。[CSS Text](https://drafts.csswg.org/css-text-4/#white-space-property) 还列有 `white-space-trim`，不能因 Chromium 没有返回就从 GSS 删除。

`margin:var(--space)` 在 CSSOM 中有四个名字，但各自的字符串为空，CDP 在该版本报解析错误；这不是无效 CSS，而是变量替换前不能分别求出四个值（见 [CSS Variables 的 pending-substitution](https://drafts.csswg.org/css-variables/#variables-in-shorthands)）。`all:unset` 在 CSSOM 中只有 `all`，CDP 不接受它作为 shorthandName，也不表示它只写一个属性。逻辑与物理方向是否重叠、声明组回退、浏览器目标支持、GSS scope membership 同样不是这两个 API 能回答的。

## 现有库与机器可读数据

- [Lightning CSS Rust PropertyId](https://docs.rs/lightningcss/latest/lightningcss/properties/enum.PropertyId.html) 提供 `is_shorthand`、`longhands`；[Property](https://docs.rs/lightningcss/latest/lightningcss/properties/enum.Property.html) 提供 `longhand`。当前仓库安装的 Node 1.33.0 公开 transform/visitor，而非上述通用 Rust 查询接口。实测 visitor 能分解 margin 的四侧，但 `white-space:pre` 只给 `pre`，`text-wrap:pretty` 是 `custom`，含变量的 margin 是 `unparsed`。可用于它认识的值，不能单独兜住 #65。
- [W3C Webref](https://github.com/w3c/webref) 从规范提取属性数据；[上游讨论 #1851](https://github.com/w3c/webref/issues/1851) 记录了子简写与 reset-only 遗漏问题。使用时应锁版本、展平子简写并独立验证隐式重置。[Blink 源表](https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/core/css/css_properties.json5) 与 [WebKit 源表](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/css/CSSProperties.json) 可作引擎实现对照，不直接等同于跨引擎规范。

## Rust 拆值与规范写入集合：两个不同的接口

对维护者工具固定 `lightningcss = { version = "=1.0.0-alpha.72", default-features = false }`（crates.io 的 Rust crate，不是 Node 包版本）。以下代码可放在临时 Cargo 项目的 `src/main.rs`，用 `cargo run` 复查。它不需要进入 Compiler 的 npm 依赖：

```rust
use lightningcss::properties::{Property, PropertyId};

fn main() {
    for (name, value) in [("margin", "1px 2px"), ("margin", "var(--space)"),
                          ("border", "1px solid red"), ("white-space", "pre"), ("all", "unset")] {
        let id = PropertyId::from(name);
        let decl = Property::parse_string(id.clone(), value, Default::default()).unwrap();
        println!("{name}: {value} shorthand={}", id.is_shorthand());
        for child in id.longhands().unwrap_or_default() {
            let v = decl.longhand(&child).map(|p| p.value_to_css_string(Default::default()).unwrap());
            println!("  {}: {:?}", child.name(), v);
        }
    }
}
```

| 输入 | Rust 实测 | 对生产编译的含义 |
| --- | --- | --- |
| `margin:1px 2px` | 返回四侧及值 `1px/2px/1px/2px` | 库能拆这个具体值，不代表所有值可拆。 |
| `margin:var(--space)` | 仍列出四侧，但值为 `Unparsed`，四次 `longhand` 均为 `None` | 保留简写与顺序；不填空值。 |
| `border:1px solid red` | 仅 12 个宽度／样式／颜色，不含五个 `border-image-*` | `longhands()` 不是供剪枝使用的完整写入集合。 |
| `white-space:pre`、`all:unset` | `is_shorthand()` 均为 `false`，无长手列表 | 不能从空列表推出独立属性，更不能据此删声明。 |

规范数据可以补另一部分：`@webref/css@8.8.0` 的 `css.json` 中，`border.longhands` 给出三个子简写，`border.resetLonghands` 另列 `border-image`。递归展开两类边才得到 12 个常规写入和 5 个仅重置写入。`word-wrap.legacyAliasOf` 给出 `overflow-wrap`。但该快照的 `white-space.longhands` 没有 GSS 已登记的 `white-space-trim`，`columns.longhands` 也未列 Chromium 观测到的 `column-wrap` 重置。因此规范数据也应生成**候选**而非无条件覆盖生产表。维护者可用 `npm pack @webref/css@8.8.0` 查看原始记录；实测 `package/css.json` 的 SHA-256 为 `cf198a6fe97c168c30226c9c55732e013d8b39997b7df764f50d6af4c3038cb7`。

复查整个目录：先运行下文的 `property-effects:audit`，再将上述 tarball 解包到临时目录，执行 `node tests/browser/webref-effects-audit.mjs <临时目录>/package/css.json`。脚本校验数据摘要，仅对有显式长手、重置或别名元数据的条目展开关系，在 `artifacts/property-effects-audit/webref-candidates.json` 中分别列出与浏览器、与当前生产登记的差异。没有元数据不推断为单长手；数据一致也不证明任意具体值可拆。

**生产接入。** 脚本默认还会校验 `compiler/src/domain/webref-effects.generated.ts` 与重新生成的数据逐字一致；末尾加 `--write` 才会写入。允许生成的名称须经复核，长手列表直接来自固定快照，保留规范遍历次序；浏览器观测与规范写入集合不一致时停止生成。首次迁移的 56 个名称在旧登记、规范和当前 Chromium 间写入集合一致，规范遍历次序也与旧输出一致。其余仍走 `property-effects.ts` 原有登记，包括 `white-space` 的规范补充、`border` 的既有长手顺序和未知属性保护。升级数据时检查生成 diff 和行为回归，不自动扩展方向映射、剪枝或具体值展开策略。生产构建不读取审计报告，也不联网下载 Webref。

<a id="webref-update-rehearsal"></a>

### 演练固定版本更新（不切换生产数据）

从仓库根目录运行。下面以 `8.8.0` 为生产基线、`8.8.1` 为候选；两个 `css.json` 都来自指定版本的 npm tarball。只有取得快照需要网络，审计本身和用户构建都不下载数据。

```sh
work=$(mktemp -d)
for v in 8.8.0 8.8.1; do
  mkdir "$work/$v"
  npm pack "@webref/css@$v" --registry=https://registry.npmjs.org --ignore-scripts --pack-destination "$work/$v"
  tar -xzf "$work/$v/webref-css-$v.tgz" -C "$work/$v" package/css.json package/package.json
done
corepack pnpm --filter @gss-l/testing property-effects:audit
base="$work/8.8.0/package/css.json"
node tests/browser/webref-effects-audit.mjs "$base"
node tests/browser/webref-effects-audit.mjs "$base" --compare "$work/8.8.1/package/css.json" \
  8.8.1 5f468e93040d0250f5d546cd8a8e35fe4ea2a2d55c2b185a310f7032b612879e
```

`--compare` 检查基线摘要、候选包名、版本及文件摘要，只写 `artifacts/property-effects-audit/webref-update.json`。换候选时，先记录确切版本、下载来源和 `package/css.json` 的 SHA-256，再按此固定输入复查。报告分两部分：

- **`changes`：上游改了什么。** 比较两个快照的全部显式关系，不限于 MDN 目录。保留 `longhands`、`resetLonghands`、`legacyAliasOf` 和递归展开次序；若只重排长手，或把普通写入移为仅重置，集合相同也会列出。`before` 或 `after` 为 `null` 表示该版无显式关系，不是零写入。语法文本、规范链接本身的改动不是关系改动。
- **`review`：哪些可以沿用生产登记。** 对照规范链接、候选有序写入和同一份 Chromium `initial` 观测报告；目录外没有观测行，目录内 `registeredWrites: null` 表示 GSS 未登记。只在已有名单、有独立观测、写入集合相符且登记顺序不变时标为 `reviewed-writes-match`；仍须查看 `changes` 里的别名和重置差异。不在观测目录、浏览器未枚举、GSS 未登记、集合或次序不同，各有单独原因。例如 `border` 需保留现有顺序，`white-space` 需保留 `white-space-trim`；不把这些行自动覆写，也不因数据相符就扩展名单。

若确实采用候选，另行修改脚本里的生产版本和摘要，复核后对该快照执行 `--write`；按下文比较两份真实 Compiler 构建及打包后的消费产物。生成变化不自动授权改 planner，也不能据此拆 `margin:var(--space)`。

<a id="declaration-semantics-migration"></a>

## 声明语义迁移清单（基线 `1619be9`）

先在 Compiler 内分清事实和决策，不新增 package。生产查询只回答三件事：属性写什么（含别名、隐式重置或未知）、两项写入确定重叠／确定不相交／依赖方向／证据不足、具体值能否完整且等价地拆开。它不接收 scope、selector、rank、诊断或宿主配置。**数据表未登记、浏览器拒绝语法、运行时变量无值，是三种不同结果。**

下表按用途列出 `compiler/src` 对 `property-effects`、`module-order-policy`、`expand-safe-box` 的直接调用文件。同一行共享事实，不代表共享处理策略。

| 入口（基线） | 迁移给声明语义模块 | 仍由 Compiler 决定；删旧实现的条件 |
| --- | --- | --- |
| `property-effects.ts`、`webref-effects.generated.ts` | 统一查询已知的有序写入与未知状态。别名保留原拼写；`--Tone` 不等于 `--tone`。 | `effectsOfProperty('future-paint')` 目前返回原名，`classifyPropertyEffect` 却返回 `unknown`。前者可作旧算法的键，不是单写入证明。逐个标明调用意图，最后一个使用者迁移前不删旧入口。 |
| `resolve-target-declarations.ts`、`plan-descendant-conditions.ts`、`plan-structural-relations.ts` | 逐个确定 effect 求交，不能用可能方向重叠替代。 | 目标资格、条件蕴含、importance、胜者和部分保留由原 planner 决定。确认未竞争效果、来源及绑定不变才切换。`plan-pseudo-element-conditions.ts` 间接复用后代 planner，仍按伪元素分组。 |
| `module-order-policy.ts`、`rule-order-planner.ts` | 抽出方向族关系及确定包含关系。 | “同高度逻辑先、物理后”、包含深度和最终平局键是输出政策。只有比较结果与旧排序等价才移除重复关系表，不把最终次序搬进事实模块。 |
| `fixed-module-ranks.ts`、`module-local-atom-ranks.ts`、`semantic-order-heights.ts`、`plan-module-relations.ts` | 查询可能竞争、精确单长手、物理／逻辑类别。 | 哪些主体同场竞争、平局如何保护、哪些 occurrence 可共用 atom，由绑定和排序决定。验证 rank、orderSlot、类名及浏览器胜负后再替换旧谓词。 |
| `validate-declarations.ts`、`external-emission.ts` | 查询写入是否已知、单规则内确定的交集、跨规则的潜在交集。 | 前者规划 fallback 及相连的写入组，后者检查外部目标。未知不能用空集证明互不干扰。相邻组、非相邻位置、`GSS1204/1205` 与失败更新保留上版均不变，才移除旧查询。 |
| `validate-logical-physical-conflicts.ts`、`module-contribution.ts` | 查询属性类别与方向关系；应用层据此识别未知项。 | `GSS1206` 的既有范围比“可能重叠”窄，不能用一张别名表直接替换。深路径、compatibility、strict、preserved／拒绝仍在 Compiler 编排。诊断顺序、范围和快照均不变才切换。 |
| `expand-safe-box.ts`（由 `module-contribution.ts` 调用） | 首批只提取现有双端／四侧值分配和已证明的值域。不能拆，返回保留原声明；不得把它解释为解析时无效。 | fallback 组、跨 scope 隔离、真实竞争、复制来源及是否应用替换仍由 Compiler 判断。静态负 padding 的既有过滤单独验证，不推广成通用删值规则。正反序、计算时失效、未竞争长手及 source map 一致后才删除旧分配逻辑。 |

**数据维护也要迁移。** `property-effects-audit.mjs` 负责独立的 CSSOM 观测；`webref-effects-audit.mjs` 的 `reviewed` 是首批迁移名单，不是 CSS 属性目录。更新时先[生成带版本和来源的差异报告](#webref-update-rehearsal)，再按证据类别批量审阅。无明确关系的数据不自动升为单长手。保留 `border` 五项 reset 和 `white-space` 的故障对照，不用同一份生成数据充当预期和实际值。

### 生产切换与基线对照

`knownPropertyWrites` 是生产写入查询：已登记返回有序列表（含重置），未知返回 `undefined`，不判断具体值是否有效。分类、登记检查都从这个查询派生。Compiler 另用 `writesForAtomization` 判断能否在这个选择器上使用已知事实。固定 Webref 表在首批 56 项之外收录了四个逻辑单侧边框；这四项只对同节点外部条件解除拒绝，[不迁移已能编译的本地模块](PROPERTY-ORDER-DESIGN.md#逻辑单侧边框识别写入不等于切换整模块输出)。准入前可为未登记用于当前输出路径的声明保留原名键，这不是确定写入或安全剪枝的证据。

已审核的双端／四侧值分配由 `boxValueSyntax` 处理；它接收分量，不把拆分失败当成语法诊断。Compiler 决定是否替换原声明，见[值分配与规则准入](PROPERTY-ORDER-DESIGN.md#既有-box-安全展开策略的扩展边界)。

对照用两份真实构建，不在测试进程替换新接口。修改前先构建 Compiler，保留其 `dist` 及可解析的包依赖；修改后再次构建。从根目录运行 `node tests/property-write-compare.mjs <旧构建的dist目录> compiler/dist`，逐项比较分类、有序写入、原名键以及公开 `replaceStylesheet` 和 `finalize` 结果。两版使用相同登记数据时，此检查证明迁移兼容性，不代替 Webref／浏览器对事实本身的核验。

### 切换顺序和停点

1. **旁路读事实，不接管输出。** 先以 56 个已迁移关系、手写例外、自定义属性和未知项比对新旧答案；沿用[基线验收](https://github.com/Gogo-Bytes/GSS-l/issues/70#issuecomment-7239149934)的 653 个输入核对有序 effects、诊断和公开 `replace`／`finalize` 结果。新接口明确表示未知，旧接口沿用原名时，在对应调用点比较其行为，不伪造一个相等的写入集合。
2. **按上表用途分批切换。** 先识别与确定写入，再迁移方向关系，最后迁移值分配。每批旧路径可独立回退；无意的 CSS、scope、manifest、来源或诊断差异一项即停。单属性基线不能证明排序：另用既有 `margin:var(--space);margin-left:9px`、逻辑／物理方向以及结构／伪元素竞争用例核对原生结果和独立预期。发现既有错编单列，不混入等价重构。
3. **演练一次数据更新。** 正常关系只产生数据与审核差异，不改 planner；冲突注明上游证据与保留策略。生产仍用静态表，打包后的消费项目无需 Cargo 或浏览器。只有独立调用者或数据版本周期确有需要，且接口不引用 GSS 类型，才评估 workspace 包；公开发布不在本次范围。

## 可行性抽查与实施建议

沿用项目已有 mdn-data 2.27.1 的 484 个 standard 非前缀名称，每项在新 style 对象上设置 `initial`。Chromium 实测 83 项枚举到多个名称；其中 21 项有至少一个名称不在当前 `effectsOfProperty` 集合中。分母包括未登记属性，浏览器还可能暴露实现名，因此这是差异候选，不是 21 个 Bug，更不是 CSS 支持率。

建议先用上述独立观测对**已经登记为独立属性**的条目做离线审计。验收是临时还原 #65 旧分类后，无需在扫描器点名 white-space 也能检出。保留规范补充、版本和差异理由，不自动用单引擎列表覆盖 Compiler。在写入集合已知但值拆分不可靠时，保留简写并维持必要顺序；若连语义顺序都未知，不以原样 CSS 偷换 GSS ownership。该调研未验证其他引擎或 Rust 绑定。

## 复跑 #70 离线审计

从仓库根目录执行 `corepack pnpm --filter @gss-l/testing property-effects:audit`。前提是按 lockfile 安装 workspace 依赖，并已安装该版 Playwright 的 Chromium。命令先构建当前 Compiler，再对 MDN 目录的每个属性单独设置 `initial`，把枚举结果和登记分类逐项写入 `artifacts/property-effects-audit/report.json`。两个故障对照只修改比较时传入的登记：把 `white-space` 退回独立属性、从 `border` 删除五个 `border-image-*`。任一漏项未检出或当前登记丢失对应写入，命令失败。其他差异生成报告供复核，不自动失败或改表。工具只在私有测试工作区运行。

基线后已按 [CSS Text Decoration 的 text-emphasis 定义](https://www.w3.org/TR/css-text-decor-3/#text-emphasis-property) 登记 `text-emphasis-style` 和 `text-emphasis-color`。`text-emphasis-position` 独立，不被简写重置；登记写入不代表展开具体值。

[`container`](https://www.w3.org/TR/css-contain-3/#container-shorthand) 同时写入 `container-name` 和 `container-type`。例如 `container:card` 会把之前的 `container-type:inline-size` 重置为 `normal`，后代的 `@container card (min-width: …)` 不再按这个容器的宽度匹配。编译器保留简写，由浏览器解析变量值和匹配查询；这项登记不改变 `@container` 条件的配置规则。

[Motion Path 的 `offset`](https://www.w3.org/TR/motion-1/#offset-shorthand) 写入 position、path、distance、rotate 和 anchor；它不重置独立的 `translate`、`rotate`、`scale`、`transform-box` 或 `transform`。这些属性即使共同影响几何位置，也不能按同一写入互相删除。 [SVG 的 `marker`](https://www.w3.org/TR/SVG2/painting.html#MarkerProperty) 写入 start、mid 和 end；`url(#arrow)` 仍由浏览器引用文档内的标记，不拆简写值。

历史基线（mdn-data 2.27.1、Playwright 1.58.2、Chromium 145.0.7632.6）：484 项中 83 项枚举到多个名字，其中 21 项有浏览器列出而 Compiler 未登记的名字：

| 属性数 | 复核结果 |
| ---: | --- |
| 17 | 简写本身未登记，如 `container`；不能仅凭展开结果判断编译有误。 |
| 3 | `border-spacing`、`mask`、`mask-position` 的缺项全是引擎前缀名，不当成标准长手登记。 |
| 1 | `columns` 的 Level 1 登记与 [Multi-column Level 2 草案](https://drafts.csswg.org/css-multicol-2/#columns) 有差距：后者还写 `column-height`，并隐式重置 `column-wrap`。Chromium 与草案一致。实测 `.a { column-wrap:nowrap; columns:2 }` 和相反顺序都触发 `GSS1104`、保留原声明顺序，没有据此复现错误排序。 |

报告同时保留反向差异（登记有、浏览器未列出）和空观测；两者均需另查规范、引擎或具体输入。例如 `white-space-trim` 不因 Chromium 未列出而删除。名称相同也不是语义等价证明（如 `all`），此工具不判断值能否拆分、方向别名或多引擎支持。

V2 已取消上述整文件保留路径。复测 `columns:2; column-wrap:nowrap` 时，旧登记导致后写的 `nowrap` 被排到简写之前，Chromium 145 得到 `auto`。现已补齐两项写入，并将表中三个引擎前缀案例纳入[可能竞争的别名排序](PROPERTY-ORDER-DESIGN.md#possible-writes)。离线审计仍将这些前缀名与标准写入分列。
