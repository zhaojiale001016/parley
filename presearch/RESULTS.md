# Parley 预研实测结果（进行中）

> 实验环境：macOS arm64, Node v24.21.0, kscc 1.3.8（Claude Code 兼容发行版，走内部网关）, codex-cli 0.165.0
> 日期：2026-12-18

## E1 MCP stdio 桥最小连通 —— ✅ 通过

| 验证项 | 结果 |
|---|---|
| 最小 server（官方 SDK 1.32.3） | echo/wait_test 工具 + resource + instructions 全部正常 |
| kscc（Claude Code 系）注册成本 | **一条命令** `kscc mcp add parley-presearch -- node server.mjs`，写入 `~/.kscc.json` 项目作用域，立即 Connected |
| kscc 端到端调用 | agent 自主发现并调用 `parley_echo` 成功返回 ✅ |
| codex 注册成本 | `codex mcp add` 同样一条命令 ✅ |
| codex 端到端调用 | ⚠️ 未测通——本机直连 api.openai.com 失败（TLS EOF），系统代理 127.0.0.1:7900 也不通；**用户环境网络问题，非协议问题**，待用户协助 |
| instructions 注入 | 客户端可读取（SDK 层验证 ✅）；agent 行为层面待观察 |
| 原生 claude 二进制 | ⚠️ 在本 shell 中 SIGKILL（308MB Bun 编译二进制，原因未明，疑似 sandbox/EDR）；**改用 kscc 等效验证——kscc 与 Claude Code hooks/MCP 格式完全兼容**（实测其 settings.json 与官方格式一致） |

## E3 长轮询工具调用接受度 —— ✅ 通过（余量充足）

| 档位 | 结果 |
|---|---|
| 30s blocking tool call | 正常返回，无中断无报错，agent 自述无异常感知 |
| 60s blocking tool call | 正常返回（端到端 70s，含 10s 启动/推理开销） |

**结论：`parley_wait` 长轮询设计余量充足，30-60s 窗口可用。**

## E2 唤醒链路 —— ✅ 核心机制全部验证（crown jewel）

**机制链验证（headless 模式，kscc）：**

| 验证项 | 实测数据 |
|---|---|
| Stop hook 是否触发 | ✅ 每轮结束必触发，payload ~522-603 字节 |
| block 注入是否生效 | ✅ 输出 `{"decision":"block","reason":...}` 后 agent 立即继续新一轮并正确处理注入内容 |
| 注入内容理解 | ✅ agent 准确概括注入的联调消息（refundStatus 枚举、契约版本更新等） |
| 二次停止 | ✅ 处理完后再次触发 hook，无新消息则 ALLOW，干净退出 |
| **hook 内长轮询** | ✅ hook 进程内部 poll **110s 未被杀死**（timeout 配置 120s 生效）；25s 档位同样验证 |
| **消息检测延迟** | ✅ 注入后 **827ms** 内检测到并 block（1s 轮询间隔；生产用 HTTP 长轮询可近零延迟） |
| 等待期间 token 消耗 | **0**——等待完全发生在 hook 进程（纯 Node 文件轮询），模型不参与 |

**关键架构结论：「hook 内长轮询 + block 注入」的零 token 值守唤醒链路成立。**
产品化模型：agent 值守态 = 每轮结束自动进入 hook 长轮询（预算内零成本），消息到达 <1s 注入唤醒。
遗留问题（见 03-预研计划后续任务）：
- Q1 预算耗尽 ALLOW 后的再武装（re-arm）成本：block-keepalive 微轮成本/周期，或更长 timeout 上限（待测 600s+）
- Q2 交互模式（非 headless）下 hook 长轮询时用户输入体验——需人工实测
- Q3 并行 headless resume 注入（`kscc -p --resume`）与交互会话的锁冲突——未测

## E5 SQLite 多进程并发 —— ✅ 通过

| 验证项 | 结果 |
|---|---|
| 1 写进程（20 msg/s × 60s = 1200 条）+ 3 读进程并发 | 写 0 错误；读 248 次 0 错误 0 异常；最终计数一致 1200 |
| WAL + busy_timeout=5000 | 零 SQLITE_BUSY |

**结论：SQLite WAL 单写多读完全满足房间级负载，无需过早引入重型存储。**

## E6 mDNS —— 未开始

## E4 OpenAPI diff 选型 —— 进行中（brew 安装 oasdiff / openapi-changes）
