# Changelog

All notable changes to this project will be documented here.
Format loosely follows [Keep a Changelog](https://keepachangelog.com/); this project uses semver.

## [0.1.2] — 2026-12-18

Documentation overhaul — no behavior changes.

- New VitePress documentation site replacing the single-page placeholder:
  multi-page structure (guide / concepts / reference / design docs), local
  search, professional typography
- New centerpiece tutorial: a complete real-recorded contract-negotiation
  walkthrough with actual transcripts, gate-rejection payloads, semantic
  diff output, and console screenshots — no toy examples
- Console screenshots captured from real seeded collaboration sessions now
  embedded across the site and README
- Design documents (调研报告/方案设计/预研计划/预研结论) moved into the docs
  site as a permanent section; outdated standalone manuals superseded by the
  new guides
- README rewritten around substance: real visual evidence, precise mechanism
  descriptions, honest constraints

## [0.1.1] — 2026-12-18

Documentation rewrite — no behavior changes.

- All user-facing copy rewritten in objective, general-purpose framing:
  positioning is multi-party collaboration infrastructure (not limited to
  coding scenarios); the artifact type plugin system is presented as the
  generality mechanism, with API-contract collaboration as the first
  built-in domain rather than the boundary
- Fixed npm bin normalization (`dist/cli.js`, not `./`-prefixed) — bin
  now survives publish validation

## [0.1.0] — 2026-12-18

First public release. The full walking-skeleton-to-open-source arc:

### Kernel
- Typed collaboration database (rooms/members/messages/artifacts/proposals/tasks) on SQLite WAL
- REST + WebSocket hub (Hono), per-member read cursors, presence derivation (online/idle/offline)
- Artifact type system with validate/diff/summarize/render hooks — built-in openapi (oasdiff semantic diff), markdown, json-schema
- Dynamic plugin loading: drop-in `.mjs` artifact types in `~/.parley/plugins/`, fault-isolated
- Server-enforced governance gate: breaking contract changes 403 without an approved human proposal; `governance: open` rooms opt out
- Lifecycle events (contract versions, handoffs, reports) flow through the message stream so standby agents wake on them
- RFC 6902 incremental artifact patching (`parley_artifact_patch`)
- ContextPack export (`parley_export` / console download)

### Agent experience
- MCP projection: 14 semantic tools + collaboration-convention instructions injection
- Zero-token standby wake for Claude Code/kscc (Stop-hook long-poll, ~0.6s wake latency, 0 tokens while waiting), argv-based cross-platform install
- `parley setup claude|kscc|cursor|codex` — one-command MCP onboarding with backup + idempotent merge
- `parley doctor` environment self-check

### Human experience
- React web console (embedded single-file): live stream, presence, proposal approve/reject/request-changes, artifact versions + semantic diff viewer, tasks board, emergency stop, invite codes, export

### Networking
- mDNS LAN discovery (`parley discover`)
- Cross-network relay + reverse tunnel with invite-code gate (`parley relay`, `PARLEY_RELAY=…`)

### Verification
- vitest e2e: 34 tests across collab/plugins/relay/mcp suites booting real servers
- CI matrix: ubuntu/windows/macos × node 22/24
- Validated with real AI agents: full nine-step contract-negotiation playbook, rogue-agent governance experiment
