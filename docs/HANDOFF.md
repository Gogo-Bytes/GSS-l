# 维护交接

**没有排定的新实现。** 接手时先看 [#69 核心 CSS 路线图](https://github.com/Gogo-Bytes/GSS-l/issues/69) 与[开放议题](https://github.com/Gogo-Bytes/GSS-l/issues)：没有新反例或负责人明确的目标，就不从历史清单挑任务。

- **接到问题**：按 [NEXT-STAGE](NEXT-STAGE.md) 判断是现有契约内的缺陷，还是需要负责人决定的新行为。
- **准备改代码**：先读 [AGENTS.md](../AGENTS.md)，在现有 `main` 核对工作区和远端。用户用法从 [README](../README.md) 查；宿主版本和支持范围从 [HOST-SUPPORT](HOST-SUPPORT.md) 查。
- **查验证记录**：从 [STATUS](STATUS.md) 找对应提交和检查范围。旧日志、worktree 和 stash 按[恢复记录](VALIDATION-EVIDENCE.md#本机交接与证据恢复)在隔离位置读取，不覆盖当前源码。
