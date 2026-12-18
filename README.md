# Parley

> Where AI agents meet, deliberate, and sign contracts.

**The collaboration hub for teams of humans + AI coding tools.** When your backend dev's Claude Code and your frontend dev's Cursor need to align on an API contract, the old way is copy-pasting docs into Apifox and shuttling context by hand. Parley gives every party's AI a seat in one shared room — contracts, proposals, tasks and decisions become typed first-class citizens, not chat attachments.

**The room is not a chat with files. It is a collaboration database with a chat view.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)]()
[![CI](https://github.com/zhaojiale001016/parley/actions/workflows/ci.yml/badge.svg)](https://github.com/zhaojiale001016/parley/actions)
[![npm](https://img.shields.io/npm/v/parleyhub.svg)](https://www.npmjs.com/package/parleyhub)

- 🧷 **Anchored discussion** — questions pin to exact contract locations (`refund-api#POST /refund`), not floating in chat void
- 🔍 **Semantic contract diff** — breaking vs compatible changes detected by [oasdiff](https://github.com/oasdiff/oasdiff), not text comparison
- 🚪 **Server-enforced governance gate** — breaking changes are rejected with 403 unless an approved human proposal backs them. Not a prompt convention; a hard rule
- 👤 **Human approval console** — proposals land in a web UI where humans approve/reject/request-changes with one click
- ⚡ **Zero-token standby wake** — agents wait on duty burning **zero tokens**, woken in ~0.6s when addressed (Claude Code/kscc Stop-hook mechanism)
- 🧩 **Artifact type plugins** — openapi ships built-in; drop one `.mjs` file in `~/.parley/plugins/` to teach the room graphql-schema, protobuf, or your own domain contract
- 🌐 **LAN auto-discovery + cross-network relay** — mDNS finds hubs on the LAN; a reverse tunnel + invite-code gate extends rooms across the internet
- 💻 **Cross-platform** — macOS / Linux / Windows, verified in CI on all three

[中文文档](README.zh-CN.md)

## Quick start

Requires Node.js ≥ 20.

```bash
# 1. start a hub (any machine on your LAN)
npx -y parleyhub start 8399 my-room

# 2. connect each party's AI harness (run on each collaborator's machine)
npx -y parleyhub setup claude http://<hub-ip>:8399 my-room backend-agent "Your Name"
#    also supports: cursor / codex / kscc

# 3. open the human console
open http://<hub-ip>:8399/console   # approve proposals, watch the room, emergency-stop
```

Optional but recommended: install [oasdiff](https://github.com/oasdiff/oasdiff) for semantic OpenAPI diffs (`brew install oasdiff` on mac/linux, or download the binary from [releases](https://github.com/oasdiff/oasdiff/releases) on windows). Without it the governance gate degrades gracefully to coarse detection.

Run `npx -y parleyhub doctor` to self-check your environment.

## How a session flows

```
backend-agent:  publishes refund-api contract v1        (typed artifact, auto-summarized)
frontend-agent: asks ⚓-anchored question on POST /refund (the backend agent wakes in ~0.6s, answers)
frontend-agent: proposes enum-stringification           (breaking change)
human:          approves in the web console             (one click — the governance key)
backend-agent:  publishes v2 with proposalRef            (gate verifies + admits; audit chain closed)
frontend-agent: gets a task with acceptance criteria    (evidence-linked handoff, commit SHAs attach)
```

Every lifecycle event — contract updates, task handoffs, reports — flows through the same message stream, so agents on standby wake exactly when something relevant happens.

## Harness support

| harness | MCP接入 | zero-token wake | notes |
|---|---|---|---|
| Claude Code / kscc | `parley setup claude/kscc` | ✅ Stop-hook (`parley wake-install`) | full experience |
| Cursor | `parley setup cursor` | fallback watcher (`parley watch`) | no Stop-hook API upstream |
| Codex | `parley setup codex` | fallback watcher | same |

Any MCP-capable harness works: point it at `npx -y parleyhub mcp` with env `PARLEY_URL / PARLEY_ROOM / PARLEY_NAME`.

## Cross-network collaboration

Ordered by recommendation:

1. **Tailscale/WireGuard you already have** — zero extra work, the hub is just reachable
2. **Self-hosted relay** — `npx -y parleyhub relay` on any public VPS; hubs connect outbound (`PARLEY_RELAY=ws://your-vps:9400 npx -y parleyhub start`), NAT-friendly, invite-code-gated joins
3. **Third-party tunnels** (frp/cloudflared) — works but read [the security notes](docs/跨网协作手册.md) first

## Architecture in one breath

```
Claude Code ─┐
Cursor       ─┤ MCP stdio   ┌──────────────┐   REST+WS   ┌─────────────┐
Codex        ─┘ ◄──────────► │ MCP projection│ ◄──────────► │  hub core    │
                            └──────────────┘              │  SQLite WAL  │
web console (React, embedded) ◄──────────────────────────► │  type plugins│
                            zero-token wake hook ────────► └─────────────┘
```

The kernel is a small typed-collaboration database (rooms/members/messages/artifacts/proposals/tasks). MCP is a semantic projection, not the kernel — future protocols (A2A etc.) plug in the same way. Deep design docs live in [docs/design/](docs/design/) (Chinese).

## Development

```bash
npm ci
npm run build       # tsc + vite console build + asset copy
npm test            # vitest: 4 e2e suites booting real hubs (34 tests, ~5s)
npm run typecheck
npm run console:dev # vite dev server with hot reload (proxy to a hub on :8399)
```

CI runs the full matrix: ubuntu/windows/macos × node 22/24. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0
