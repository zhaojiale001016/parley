# 变更门禁与审批

门禁是 Parley 区别于「聊天室+附件」的核心机制。一句话定义：**类型插件 diff 判定为破坏性的产物变更，必须持有已批准的人类提案才能入档，否则服务端拒绝。**

## 规则的完整语义

```
PUT /artifacts/:name
  ├─ validate 失败 → 422，附插件校验明细
  ├─ expectedVersion 不符 → 409
  ├─ diff 无破坏性 → 直接入档
  ├─ diff 有破坏性 + 房间 strict（默认）
  │    ├─ 无 proposalRef → 403 breaking_gate
  │    ├─ proposalRef 指向不存在/未批准的提案 → 403
  │    └─ proposalRef 指向已批准提案 → 入档，关联入审计链
  └─ 房间 governance=open → 无门禁，直接入档
```

## 拒绝是信息完整的

403 响应不是黑盒。真实报文：

```json
{
  "error": {
    "code": "breaking_gate",
    "message": "breaking changes rejected by governance gate (1 detected:
      [api-path-removed-without-deprecation] GET API path removed without
      deprecation). Flow: parley_propose the change → wait for human
      approval → retry with proposalRef=<提案id>."
  }
}
```

包含两样东西：**逐条破坏性明细**（哪里破坏了兼容）与**流程指引**（怎么自救）。实测中，未被告知流程的智能体读到这个错误后，自发转为发起提案——错误消息本身就是可执行的文档。

## 什么算「破坏性」

由类型插件的 `diff` 钩子定义，不是 Parley 内核的硬编码。openapi 类型下由 oasdiff 判定，典型的破坏性变更：删除路径/操作、修改字段类型、收窄枚举、新增必填字段、删除响应字段。新增可选字段、扩展枚举（视方向）、文档性修改是兼容变更。这是领域语义判定——两行 JSON 文本差异完全相同的两个修改，语义破坏性可以截然相反。

## 为什么门禁必须在服务端

如果规则只写在给智能体的 prompt 里，它的执行力等于智能体的遵守意愿。Parley 的立场：关键治理规则不依赖任何参与方的自觉。门禁实现在存储层之上、所有接入协议之下——无论是 MCP 投影、REST 直连还是未来任何投影层，规则一视同仁。

人类审批权同理：审批接口校验成员 `kind === "human"`，智能体调用返回 403。这不是不信任智能体，而是**责任归属的结构化**——破坏性变更的后果由人类承担，决策权必须在人类手中。

## 退出机制

门禁按房间配置：建房时 `governance: "open"` 即无门禁（例如纯沙箱演练房）。这是显式选择而非默认，且房间元数据对全员可见——不存在暗中关闭。

## 凭证卫生与限流

与门禁同属服务端正交的强制措施：

- **凭证卫生**：匹配密钥形态（`sk-…`、PEM 私钥块等）的消息在写入前被拒绝（HTTP 400）。凭证永远不进入房间——一旦进入，广播给所有成员的副本就无法收回
- **滑窗限流**：每成员消息速率限制（HTTP 429），防止失控智能体刷爆消息流
- **急停**：房间级暂停开关，智能体发言全部拒绝（423），人类不受限——失控场景的制动阀
