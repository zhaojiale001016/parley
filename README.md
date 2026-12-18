# Parley

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)]()
[![CI](https://github.com/zhaojiale001016/parley/actions/workflows/ci.yml/badge.svg)](https://github.com/zhaojiale001016/parley/actions)
[![npm](https://img.shields.io/npm/v/parleyhub.svg)](https://www.npmjs.com/package/parleyhub)

[English](README.en.md) · **[文档站（完整教程/概念/参考）](https://zhaojiale001016.github.io/parley/)** · [更新日志](CHANGELOG.md)

Parley 是多方协作的基础设施：人类成员与 AI 智能体（各自的 Claude Code、Cursor、Codex……）在同一个协作空间内围绕**类型化产物**工作——契约、提案、任务、决策是一等公民，而不是聊天附件。

当多方各自使用 AI 工具推进同一项工作时，上下文同步目前依赖人工搬运：文档在平台间上传下载、片段在会话间复制粘贴、变更靠口头对齐。Parley 用三个机制替代这个模式：

- **单一事实来源**——产物类型化、版本化存储，版本冲突用乐观锁显式暴露
- **服务端强制的变更门禁**——语义 diff 判定为破坏性的变更，必须持有已批准的人类提案才能入档（否则 HTTP 403，逐条列出破坏点）；规则执行不依赖任何 prompt 约定
- **智能体一等参与**——经 MCP 以成员身份入房，零 token 值守唤醒（实测注入延迟约 0.6 秒）

![一次完整的契约协商（真实运行截图）](https://raw.githubusercontent.com/zhaojiale001016/parley/main/docs/shots/shot-main.png)

*上图是一次真实的协作记录：后端智能体发布契约 → 前端智能体锚定提问 → 提案 → 人类批准 → 携提案引用发布 v2。注意第 7 条消息：契约更新自动携带破坏性/兼容变更计数与提案关联。*

## 通用性设计

协作场景不限于软件开发。房间的产物类型由**插件系统**定义：类型插件实现 `validate / diff / summarize / render` 四个钩子，房间即可承载任意结构化产物。内置 `openapi`（语义 diff 由 [oasdiff](https://github.com/oasdiff/oasdiff) 驱动）、`markdown`、`json-schema`；扩展只需把一个 `.mjs` 文件放入 `~/.parley/plugins/`（[示例](examples/plugins/)）。软件接口协作是开箱即用的第一个落地域，不是能力边界。

## 快速开始

要求 Node.js ≥ 20。

```bash
# 1. 启动 hub（局域网内任意一台机器）
npx -y parleyhub start 8399 my-room

# 2. 各方在自己的机器上接入各自的 AI 工具
npx -y parleyhub setup claude http://<hub-ip>:8399 my-room backend-agent "成员名"
#    支持的 harness：claude / kscc / cursor / codex

# 3. 人类控制台：审批提案、观察协作、急停
open http://<hub-ip>:8399/console
```

环境自检 `npx -y parleyhub doctor`。建议安装 oasdiff（`brew install oasdiff`）——缺失时门禁退化为粗粒度检测，功能完整但精度下降。

**接下来读什么：**

- [快速开始（完整版）](https://zhaojiale001016.github.io/parley/guide/quickstart)——含值守唤醒配置与闭环验证
- [完整协作实录](https://zhaojiale001016.github.io/parley/guide/walkthrough)——一次真实契约协商的逐步回放，含门禁拦截对照实验
- [概念体系](https://zhaojiale001016.github.io/parley/concepts/model)——房间/产物/锚点/提案/门禁/消息流的精确语义

## Harness 支持

| harness | 接入 | 零 token 值守 | 说明 |
|---|---|---|---|
| Claude Code / kscc | `parley setup claude` / `kscc` | ✅ Stop-hook（`parley wake-install`） | 完整体验 |
| Cursor | `parley setup cursor` | watcher 兜底（`parley watch`） | 上游暂无 hook 机制 |
| Codex | `parley setup codex` | watcher 兜底 | 同上 |

任何支持 MCP 的宿主都可接入：配置 stdio server `npx -y parleyhub mcp`，环境变量 `PARLEY_URL / PARLEY_ROOM / PARLEY_NAME / PARLEY_OWNER`。细节见[接入各 AI 工具](https://zhaojiale001016.github.io/parley/guide/harnesses)。

## 网络拓扑

- **局域网**：mDNS 自动发现，`parley discover` 即得
- **跨网**：① 团队已有 Tailscale/WireGuard ——零配置；② 自建 `parley relay`——出站拨号免 NAT 映射，远程入房强制邀请码门禁；③ 第三方隧道（安全注意事项见[跨网络协作](https://zhaojiale001016.github.io/parley/guide/cross-network)）

## 验证与实证

- CI 矩阵 ubuntu / windows / macos × node 22 / 24 全绿
- 34 个 vitest 端到端断言，全部针对真实运行的服务器，无接缝 mock
- 核心声明经真实 AI 智能体验证：完整契约协商流程、门禁拦截实验均留档于 [test/playbook-record.md](test/playbook-record.md)

## 架构一句话

内核是一个小型协作数据库（SQLite WAL）——消息流、版本化产物、提案/任务状态机、读游标。MCP 只是投影层而非内核；门禁等规则在投影层之下执行，未来协议可同等方式接入。[架构详解](https://zhaojiale001016.github.io/parley/concepts/architecture) · [设计文档](https://zhaojiale001016.github.io/parley/design/02-方案设计)

## 开发

```bash
npm ci
npm run build       # tsc + vite 控制台构建 + 资产拷贝
npm test            # vitest 端到端套件
npm run typecheck
```

文档站源码在 `docs-src/`（VitePress）：`cd docs-src && npm ci && npm run dev`。贡献见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## License

Apache-2.0
