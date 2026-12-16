---
name: code-hygiene
description: 提交前的代码卫生与防 Slop 审查流（借鉴 pstack 的 Subtract-Before-You-Add、Comment Sicko 独立冷审与 Prove-It-Works 门禁）。在完成非平凡代码修改、重构或准备提交前调用。
---

# Code Hygiene（防 Slop 审查流）

本技能用于消除“作者 AI 自我辩护偏差”，防止冗余注释、碎片微文件、重复逻辑与未经实证的提交进入仓库。

## 1. 动笔前：Subtract-Before-You-Add（减法先于加法）

在新建任何文件、helper、配置项或测试文件前，先回答三件事：
1. **能否复用/合并？** 是否已有同域模块或 `*.test.ts` 可承接本次改动？若新增函数 < 40 行且仅服务单一模块，直接内联或并入所属文件，禁止单开微文件。
2. **能否先删再加？** 是否有死代码、冗余分支或可被本次统一逻辑替代的旧特判？先删后加。
3. **是否踩进“造轮子”区？** 涉及 CSS/AST/SourceMap/路径处理时，对照 [CODE-STYLE.md](../../../docs/CODE-STYLE.md) 使用仓库既有库。

## 2. 收尾时：Comment Sicko 独立只读冷审

写完代码的当前上下文存在自我辩护偏差。非平凡改动在提交前，**必须调用只读 `research` 子代理**对 `git diff` 进行冷启动审查，重点核查：
1. **冗余注释**：标记所有解释“代码在做什么”、复述函数名/类型签名、`// Stage N:` 或历史日记式注释（仅保留公共 API 契约与解释 non-obvious why 的短注释）。
2. **过度拆碎 / 过度膨胀**：是否新增了 < 40 行的微文件，或把入口文件写成了 > 300 行的 God File。
3. **逻辑重复与嵌套**：是否有可提取为单个共享 helper 的相似块，或违背 Early Return 的深层嵌套。

根据冷审清单直接删改，不替冗余代码辩护。

## 3. 交付前：Prove-It-Works 实证门禁

1. 运行 `pnpm verify`（涵盖 `eslint --max-warnings=0`、`prettier --check`、全仓 `build`、全部单测与 `typecheck`）。
2. 若改动涉及编译器输出、React 适配器或宿主构建，按改动范围补跑对应端到端/浏览器检查，如实汇报实际执行范围与结果。
