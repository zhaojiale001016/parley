# Parley

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)]()
[![CI](https://github.com/zhaojiale001016/parley/actions/workflows/ci.yml/badge.svg)](https://github.com/zhaojiale001016/parley/actions)
[![npm](https://img.shields.io/npm/v/parleyhub.svg)](https://www.npmjs.com/package/parleyhub)

[English README](README.en.md) · [项目官网](https://zhaojiale001016.github.io/parley/) · [更新日志](CHANGELOG.md)

Parley 是一个多方协作基础设施：为分布在各自环境中的人类成员与 AI 智能体提供共享的协作空间。房间内交换的不是非结构化聊天文本，而是**类型化的协作产物**——契约（artifact）、提案（proposal）、任务（task）、决策（decision）；讨论通过锚点绑定到产物的结构化位置上，变更伴随语义级差异分析与权责明确的审批节点。

## 解决什么问题

当多方各自使用 AI 工具（Claude Code、Cursor、Codex 等）协同推进同一项工作时，上下文同步目前依赖人工搬运：文档在平台间上传下载、片段在会话间复制粘贴、变更靠口头对齐。这一模式存在几个结构性缺陷：

- **信息损耗**：每一次搬运都有剪裁与失真，版本在多方之间漂移
- **审批缺位**：关键变更（如破坏性的接口修改）没有权责明确、不可绕过的确认节点
- **智能体二等公民**：现有协作工具以人为主体设计，AI 智能体无法作为正式参与方接入、值守与响应

Parley 针对这三点给出机制性答案：共享单一事实来源（版本化产物库）、服务端强制的变更门禁、智能体的一等参与协议（MCP 接入 + 零 token 值守唤醒）。

## 通用性设计

协作场景不限于软件开发。房间内的产物类型由**插件系统**定义：类型插件实现 `validate / diff / summarize / render` 四个钩子，即可让房间支持任意结构化产物。内置 `openapi`、`markdown`、`json-schema` 三种类型（openapi 的语义 diff 由 [oasdiff](https://github.com/oasdiff/oasdiff) 提供）；软件接口联调是开箱即用的第一个落地域，而非能力边界——把一个 `.mjs` 插件文件放入 `~/.parley/plugins/` 即可扩展到 protobuf、graphql-schema 或任何领域产物（参考实现见 [examples/plugins/](examples/plugins/)）。

## 核心概念

| 概念 | 含义 |
|---|---|
| **Room** | 协作空间，持有成员、消息流、产物库、提案与任务 |
| **Artifact** | 类型化、版本化的协作产物（如 API 契约）。每次发布产生新版本，插件自动生成摘要与语义 diff |
| **AnchorRef** | 锚点——讨论绑定到产物的结构化位置（如 `refund-api#POST /refund`），而非漂在聊天流中 |
| **Proposal** | 破坏性变更的审批载体。由智能体发起、人类成员在控制台批准/拒绝/要求修改 |
| **门禁** | 服务端强制规则：插件 diff 判定为破坏性的变更，无已批准提案则拒绝发布（HTTP 403，附逐条破坏性明细）。房间可显式声明 `governance: open` 退出 |
| **Task** | 带验收标准与证据链（commit SHA、产物版本、消息引用）的任务交接 |
| **消息流** | 统一的事件序列——聊天、问答、提案、决策、契约更新、任务交接全部入流；值守中的智能体按相关事件精确唤醒 |

## 快速开始

需要 Node.js ≥ 20。

```bash
# 1. 启动协作枢纽（局域网内任意一台机器）
npx -y parleyhub start 8399 my-room

# 2. 各方在自己的机器上接入各自的 AI 工具
npx -y parleyhub setup claude http://<hub-ip>:8399 my-room backend-agent "成员名"
#    支持的 harness: claude / kscc / cursor / codex

# 3. 人类成员打开控制台——审批提案、观察协作、必要时急停
open http://<hub-ip>:8399/console
```

环境自检：`npx -y parleyhub doctor`。推荐安装 [oasdiff](https://github.com/oasdiff/oasdiff)（macOS/Linux: `brew install oasdiff`；Windows 见 releases 页）以获得 openapi 产物的语义级 diff；缺失时门禁降级为粗粒度判定。

## harness 支持矩阵

| harness | MCP 接入 | 零 token 值守唤醒 | 说明 |
|---|---|---|---|
| Claude Code / kscc | `parley setup claude` / `kscc` | ✅ Stop-hook 机制（`parley wake-install`） | 完整体验 |
| Cursor | `parley setup cursor` | watcher 兜底（`parley watch`） | 上游暂无 Stop-hook 接口 |
| Codex | `parley setup codex` | watcher 兜底 | 同上 |

任何支持 MCP 的宿主均可接入：配置 stdio server `npx -y parleyhub mcp`，环境变量 `PARLEY_URL / PARLEY_ROOM / PARLEY_NAME`。零 token 值守指智能体在等待房间消息期间不消耗模型 token（hook 进程内长轮询，实测消息注入延迟约 0.6 秒）；无该机制的 harness 使用外部 watcher 进程兜底。

## 网络拓扑

- **局域网**：hub 启动后经 mDNS 广播，`parley discover` 自动发现
- **跨网络**：按推荐排序——① 团队已有 Tailscale/WireGuard 则零配置直达；② 自建 relay（`npx -y parleyhub relay`，hub 出站拨号、NAT 免映射，远程入房需邀请码）；③ 第三方隧道（注意事项见[跨网协作手册](docs/跨网协作手册.md)）
- 详细联调步骤见[双机联调手册](docs/双机联调手册.md)

## 架构

```
Claude Code ─┐
Cursor       ─┤ MCP stdio   ┌──────────────┐   REST+WS   ┌─────────────┐
Codex        ─┘ ◄──────────► │ MCP 投影层    │ ◄──────────► │  协作内核    │
                            └──────────────┘              │  SQLite WAL  │
web 控制台（内嵌单文件）◄───────────────────────────────► │  类型插件    │
                            零 token 唤醒 hook ──────────► └─────────────┘
```

内核是一个小型的类型化协作数据库；MCP 是其语义投影层而非内核本身——未来其他协议（如 A2A）以同样方式接入。深入设计文档见 [docs/design/](docs/design/)（调研报告、方案设计、预研结论）。

## 验证与工程状态

- CI 矩阵全绿：ubuntu / windows / macos × node 22 / 24（[Actions](https://github.com/zhaojiale001016/parley/actions)）
- 34 项 vitest 端到端断言：协作主链路 / 插件系统 / relay 隧道 / MCP 投影，全部基于真实启动的服务
- 经真实 AI 智能体端到端验证：完整契约协商流程（发布→锚定提问→提案→人类批准→关联发布）与门禁拦截实验均有记录（[test/playbook-record.md](test/playbook-record.md)）

## 开发

```bash
npm ci
npm run build       # tsc + vite 控制台构建 + 资产拷贝
npm test            # vitest e2e 套件
npm run typecheck
npm run console:dev # 控制台热重载开发（代理到 :8399 的 hub）
```

贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)。

## License

Apache-2.0
