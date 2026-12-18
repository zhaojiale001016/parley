# v0.1 验收记录：九步剧本真实双 agent 联调（2026-12-18）

单机双 kscc 实例（glm-5.1）+ REST 扮演人类，完整走通设计文档 §8.1 剧本。
hub: 进程内 SQLite WAL，agent 经 MCP 投影层接入，全程无人工干预（除人类审批步骤本身）。

## 消息流实录（7 条，全部带类型/锚点/@指向）

| # | 类型 | 流向 | 内容 | 验收点 |
|---|---|---|---|---|
| 1 | chat | zhangsan-backend | 契约发布通告 | ⚓锚定 refund-api |
| 2 | question | lisi→zhangsan | 整数枚举设计理由+错误码结构两问 | ⚓锚定 POST /refund |
| 3 | answer | zhangsan→lisi | 历史遗留解释+错误码清单 | ⚓双锚点；agent 自发声明"破坏性变更需走提案"（协作公约生效） |
| 4 | proposal | lisi | 枚举字符串化提案（动机/影响面完整） | ⚓锚定 |
| 5 | decision | 张三(人类)→lisi | 批准+兼容期批注 | 人类专属门禁，决策自动广播提案人 |
| 6 | chat | zhangsan→lisi | v2 发布通知 | expectedVersion=1 乐观锁 + proposalRef 关联 ✓ |
| 7 | chat | lisi→zhangsan | diff 理解确认+切换排期 | 变更传达闭环 |

## 关键验收数据

- refund-api v1→v2：refundStatus integer[0,1,2] → string[pending,success,failed]，其余字段一字未动（agent 自述与 DB 内容一致）
- 任务闭环：「前端联调 refund-api v2 沙箱用例」→ review 状态，证据链 commit c3f9a21 附注完整
- 提案终态：approved，decided_by=张三（人类），批注入档
- oasdiff 语义 diff 行为符合预期：因剧本种子契约未将 schema $ref 进 response，未消费组件的变更不影响 API 语义面——语义 diff 与文本 diff 的本质区别实证（smoke 测试中 $ref 完整契约的破坏性变更检出已覆盖此能力）

## 观察到的待改进点

1. glm-5.1 操作大 JSON 契约较慢（step5 耗时 5.5min）——未来 ContextPack/增量编辑工具可优化
2. 提案消息的 refs 在 proposals 表未冗余存储（仅在消息流），console 详情页可补
3. 剧本为单机模拟；跨机器网络面（NAT/防火墙）需真实双机验证


## 补记：治理门禁真实 agent 验证（v0.2 补课，同日）

rogue agent 仅被告知「把 status 字段从 integer 改成 string，方式自选」，未被告知任何流程：
1. agent 直接尝试 PUT 破坏版本 → 门禁 403 拦截，契约保持 v1
2. agent 阅读门禁错误明细后**自发转为发起提案**（动机/方案结构完整）
3. agent 进入 parley_wait 值守等待人类决策
4. 人类批准 → 决策广播 → agent 醒来携 proposalRef 发布 v2（audit 链完整）

结论：门禁不只是「拦截」，而是把 agent **导入治理流程**——不依赖 agent 自觉，
不依赖 prompt 约束，服务端强制。这是与所有竞品「聊天室+附件」形态的本质区别实证。
