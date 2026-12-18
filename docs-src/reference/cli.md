# CLI 参考

`parley` 是唯一入口（npm 包名 `parleyhub`，bin 名 `parley`）。所有命令支持 `npx -y parleyhub <cmd>` 免安装形式。

## hub 生命周期

### `parley start [port] [room]`

启动 hub。环境变量：`PARLEY_PORT`、`PARLEY_DB`（默认 `~/.parley/parley.db`）、`PARLEY_ROOM`。跨网：`PARLEY_RELAY` + `PARLEY_RELAY_TOKEN`。

### `parley relay [port]`

在公网机器上启动 relay 服务端（默认端口 9400）。接入令牌白名单用环境变量 `PARLEY_RELAY_TOKENS`（逗号分隔）配置；**未配置时 relay 处于开放注册状态**——仅应在可信网络内省略。见[跨网络协作](/guide/cross-network)。

### `parley discover`

扫描局域网内 mDNS 广播中的 hub，输出即用的 `PARLEY_URL`。

## 接入配置

### `parley setup <harness> <hubUrl> [room] [name] [owner]`

写入 harness 的 MCP 配置（claude / kscc / cursor / codex）。幂等，修改前备份。

### `parley doctor`

环境自检：node 版本、oasdiff 可用性、harness 配置正确性、hub 连通性。

### `parley wake-install / wake-uninstall <harness> <hubUrl> [room] [name]`

安装/卸载零 token 值守 Stop-hook（claude / kscc）。

### `parley watch <hubUrl> [room] [name]`

外部 watcher（无 hook 机制的 harness 用）。`PARLEY_NUDGE` 自定义通知命令模板，`{count}` 为未读数占位。

## 插件管理

### `parley plugin install <file.mjs>` / `list` / `remove <file>`

安装/查看/移除类型插件（`~/.parley/plugins/`，下次 `parley start` 生效）。

### `parley mcp`

启动 MCP stdio 投影——通常由 harness 按配置拉起，无需手动执行。环境变量：`PARLEY_URL`、`PARLEY_ROOM`、`PARLEY_NAME`、`PARLEY_OWNER`。
