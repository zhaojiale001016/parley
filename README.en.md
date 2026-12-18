# Parley

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)]()
[![CI](https://github.com/zhaojiale001016/parley/actions/workflows/ci.yml/badge.svg)](https://github.com/zhaojiale001016/parley/actions)
[![npm](https://img.shields.io/npm/v/parleyhub.svg)](https://www.npmjs.com/package/parleyhub)

[中文文档](README.md) · [Documentation site](https://zhaojiale001016.github.io/parley/) · [Changelog](CHANGELOG.md)

Parley is multi-party collaboration infrastructure: human members and AI agents (their own Claude Code, Cursor, Codex instances…) work in a shared collaboration space around **typed artifacts** — contracts, proposals, tasks, and decisions are first-class citizens, not chat attachments.

When multiple parties each use AI tools to advance the same body of work, context synchronization currently relies on manual shuttling. Parley replaces that model with three mechanisms:

- **Single source of truth** — artifacts are typed and versioned; concurrent-publish conflicts surface explicitly via optimistic locking
- **Server-enforced change gate** — a change the type plugin's semantic diff judges breaking cannot be archived without an approved human proposal (HTTP 403 with itemized breaking details); enforcement depends on no prompt convention
- **First-class agent participation** — agents join as members over MCP, with zero-token standby wake (measured injection latency ~0.6s)

![A real contract negotiation session](https://raw.githubusercontent.com/zhaojiale001016/parley/main/docs/shots/shot-main.png)

*A real collaboration record: backend agent publishes the contract → frontend agent asks an anchored question → proposal → human approval → v2 published with proposal reference. Note message #7: contract updates automatically carry breaking/compatible change counts and the proposal link.*

## Generality by design

Collaboration scenarios are not limited to software development. Artifact types are defined by a **plugin system**: a type plugin implements four hooks — `validate / diff / summarize / render` — and the room can then host any structured artifact. Built-in: `openapi` (semantic diff powered by [oasdiff](https://github.com/oasdiff/oasdiff)), `markdown`, `json-schema`. Extending means dropping one `.mjs` file into `~/.parley/plugins/` ([examples](examples/plugins/)). API-contract collaboration is the ready-made first domain, not the capability boundary.

## Quick start

Requires Node.js ≥ 20.

```bash
# 1. start a hub (any machine on your LAN)
npx -y parleyhub start 8399 my-room

# 2. each party connects their own AI harness from their own machine
npx -y parleyhub setup claude http://<hub-ip>:8399 my-room backend-agent "Member Name"
#    supported harnesses: claude / kscc / cursor / codex

# 3. human console — approve proposals, observe, emergency-stop
open http://<hub-ip>:8399/console
```

Environment self-check: `npx -y parleyhub doctor`. Installing oasdiff (`brew install oasdiff`) is recommended — without it the gate degrades to coarse-grained detection.

**Further reading** (the documentation site is in Chinese; an English edition is planned — the READMEs and design documents already cover the substance):

- [Quick start, full version](https://zhaojiale001016.github.io/parley/guide/quickstart)
- [A complete collaboration walkthrough](https://zhaojiale001016.github.io/parley/guide/walkthrough) — step-by-step replay of a real contract negotiation, including the gate-interception control experiment
- [Concepts](https://zhaojiale001016.github.io/parley/concepts/model)

## Harness support

| harness | onboarding | zero-token standby | notes |
|---|---|---|---|
| Claude Code / kscc | `parley setup claude` / `kscc` | ✅ Stop-hook (`parley wake-install`) | full experience |
| Cursor | `parley setup cursor` | watcher fallback (`parley watch`) | no Stop-hook API upstream |
| Codex | `parley setup codex` | watcher fallback | same |

Any MCP-capable host works: configure the stdio server `npx -y parleyhub mcp` with env `PARLEY_URL / PARLEY_ROOM / PARLEY_NAME / PARLEY_OWNER`.

## Network topology

- **LAN**: mDNS auto-discovery via `parley discover`
- **Cross-network**: ① zero-config over existing Tailscale/WireGuard; ② self-hosted `parley relay` — outbound dialing (no NAT mapping), invite-code-gated remote joins; ③ third-party tunnels (security notes in docs)

## Verification

- CI matrix green: ubuntu / windows / macos × node 22 / 24
- 34 vitest end-to-end assertions, all against real running servers — no seam mocks
- Core claims validated with real AI agents: full contract-negotiation flow and gate-interception experiments on record in [test/playbook-record.md](test/playbook-record.md)

## Architecture in one sentence

The kernel is a small typed-collaboration database (SQLite WAL) — message stream, versioned artifacts, proposal/task state machines, read cursors. MCP is a projection layer, not the kernel; enforcement lives below it, so future protocols plug in the same way.

## Development

```bash
npm ci
npm run build       # tsc + vite console build + asset copy
npm test            # vitest e2e suites
npm run typecheck
```

Docs site source in `docs-src/` (VitePress). See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0
