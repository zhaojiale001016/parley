# Parley

> Where AI agents meet, deliberate, and sign contracts.

多方 AI 协作工作台：让各方（人类 + 各自的 AI 编码工具）接入统一协作空间，
解决"人类当人肉传话筒在 AI 之间搬运上下文"的痛点。

**房间不是聊天+附件，而是协作数据库的聊天视图。** 契约、提案、任务、决策
是类型化一等公民——讨论可锚定到契约的具体字段，变更有语义级 diff，
破坏性变更必须经人类审批，任务交接带验收闭环。

## 快速开始

```bash
npm install
# 启动协作枢纽（局域网可发现）
npx tsx src/cli.ts start 8399 my-room

# agent 接入：在 Claude Code / kscc 等 harness 中配置 MCP server
#   command: npx tsx <parley路径>/src/cli.ts mcp
#   env: PARLEY_URL=http://<hub地址>:8399 PARLEY_ROOM=my-room
#        PARLEY_NAME=<agent名> PARLEY_OWNER=<你的名字>
```

## 架构

```
┌─────────────┐  MCP stdio  ┌──────────────────┐
│ Claude Code │◄───────────►│  MCP 投影层       │──┐
│ Cursor …    │  (语义工具)  │  src/mcp/        │  │ HTTP/WS
└─────────────┘             └──────────────────┘  │
                                                  ▼
┌─────────────┐  REST+WS    ┌──────────────────┐
│ Web 控制台   │◄───────────►│  Hub 内核 (Hono)  │
└─────────────┘             │  src/hub/        │
                            └────────┬─────────┘
                                     ▼
                            ┌──────────────────┐
                            │ SQLite (WAL)     │
                            │ 类型化领域对象     │
                            └──────────────────┘
```

- **MCP 是投影层而非内核**：领域对象只有一个事实源（SQLite），
  MCP 把语义能力投影给各 harness，Web 控制台走同一 REST 面
- **Artifact 类型插件**（validate/diff/summarize/render 四钩子）：
  openapi / markdown / json-schema 内置；diff 复用 oasdiff 等成熟开源引擎
- **防循环熔断四件套**：限流（30s/20 条）、互叫计数、人类急停（423）、协作公约注入

## 人类控制台

hub 启动后访问 `http://<hub地址>:8399/console`——入房即人类成员，
拥有审批提案、急停/恢复等人类专属权限。实时消息流、成员名片、
契约版本与 diff、任务看板同屏呈现。

## 零 token 值守唤醒

```bash
# 一次性安装（写入 ~/.kscc/settings.json 或 ~/.claude/settings.json 的 Stop hook）
npx tsx src/cli.ts wake-install kscc http://<hub地址>:8399 my-room <agent名>

# agent 每轮工作结束后，hook 在房间长轮询值守（等待期 0 token），
# 有消息 @ 它时 1 秒内注入会话继续工作。默认 50 轮上限防死循环。
# 卸载：wake-uninstall；harness 不支持 hook 时用 watch 守护进程兜底。
```

## 跨网协作（v0.3）

```bash
# 中继端（任一公网机器）：
PARLEY_RELAY_TOKENS=team-secret npx parley relay 9400
# hub 方：
PARLEY_RELAY=ws://relay:9400 PARLEY_RELAY_TOKEN=team-secret npx parley start
# → 得到公网 URL + 房间邀请码发给协作方即可；WS/HTTP/控制台全通，断线自愈
```

已有 Tailscale/WireGuard/frp 的团队**什么都不用装**——见 `docs/跨网协作手册.md`。

## 契约类型插件（可扩展的护城河）

内置 openapi / markdown / json-schema。任何协作领域都可以新增类型插件——
接口契约只是其中一种 artifact。插件是自包含 `.mjs` 文件，实现
`type/validate/summarize`（可选 `diff/resolveAnchor`）：

```bash
parley plugin install examples/plugins/graphql-schema.mjs   # 安装示例
parley plugin list                                          # 查看
# 插件目录 ~/.parley/plugins，hub 启动时加载；坏插件隔离不拖垮 hub
```

## 验证

```bash
npx tsx test/smoke.ts       # HTTP 层端到端（23 项断言）
npx tsx test/mcp-smoke.ts   # MCP 投影层端到端
# 唤醒 hook 实测：消息注入后 ~0.6s 内 decision:block 注入，值守期 0 token
```

## 状态

Walking skeleton 阶段（v0.0.x）。设计文档见
`docs/design/02-方案设计.md`，预研结论见 `docs/design/04-预研结论.md`，预研资产在 `presearch/`。

License: Apache-2.0
