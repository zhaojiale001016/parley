#!/usr/bin/env node
/**
 * parley CLI — `npx parley start` boots a hub; `npx parley mcp` runs the stdio
 * projection harnesses connect to; `parley join` prints MCP config snippets.
 */
import { openDb } from "./store/db.js";
import { Repo } from "./store/repo.js";
import { CollabService } from "./hub/service.js";
import { createApp, startHub } from "./hub/server.js";
import { registerBuiltinPlugins } from "./plugins/artifacts/index.js";
import { startMcpProjection } from "./mcp/projection.js";
import { installWakeHook, uninstallWakeHook, runWatcher } from "./wake/install.js";
import { setupHarness, doctor, type Harness } from "./setup.js";
import { homedir } from "node:os";
import { loadExternalPlugins, ensurePluginDir, defaultPluginDir } from "./plugins/loader.js";
import { startRelay } from "./relay/server.js";
import { connectTunnel } from "./relay/client.js";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

function lanAddresses(): string[] {
  const out: string[] = [];
  for (const infos of Object.values(networkInterfaces())) {
    for (const i of infos ?? []) {
      if (i.family === "IPv4" && !i.internal) out.push(i.address);
    }
  }
  return out;
}

async function cmdStart(port: number, dbPath: string, roomName: string): Promise<void> {
  registerBuiltinPlugins();
  const ext = await loadExternalPlugins();
  for (const l of ext.loaded) console.log(`[parley] external artifact type loaded: ${l}`);
  for (const f of ext.failed) console.warn(`[parley] plugin ${f.file} skipped: ${f.error}`);
  const db = openDb(dbPath);
  const repo = new Repo(db);
  if (!repo.listRooms().find((r) => r.name === roomName)) {
    repo.createRoom(roomName);
    console.log(`[parley] room "${roomName}" created`);
  }
  const service = new CollabService(repo);
  const app = createApp(service, repo);
  const { port: actualPort } = await startHub(app, port);

  // mDNS advertisement (E6-validated path)
  try {
    const bonjourMod = await import("bonjour-service");
    const Bonjour = (bonjourMod as any).default?.default ?? (bonjourMod as any).default;
    const bonjour = new Bonjour();
    bonjour.publish({ name: `parley-${roomName}`, type: "parley", port: actualPort, protocol: "tcp" });
    console.log(`[parley] mDNS broadcasting _parley._tcp.local`);
  } catch (e) {
    console.warn(`[parley] mDNS unavailable: ${(e as Error).message}`);
  }

  // optional: expose through a relay for cross-network collaborators
  const relayUrl = process.env.PARLEY_RELAY;
  if (relayUrl) {
    const room0 = repo.listRooms().find((r) => r.name === roomName)!;
    connectTunnel({
      relayUrl, localPort: actualPort,
      hubId: process.env.PARLEY_HUB_ID ?? room0.name,
      token: process.env.PARLEY_RELAY_TOKEN ?? "",
    });
    console.log(`[parley] tunnel connecting → ${relayUrl}`);
    console.log(`[parley] room invite code（远程协作者入会凭证）: ${room0.inviteCode}`);
  }

  const addrs = lanAddresses();
  console.log(`\n  parley hub up — room "${roomName}"\n`);
  console.log(`  local:   http://localhost:${actualPort}`);
  for (const a of addrs) console.log(`  lan:     http://${a}:${actualPort}`);
  console.log(`\n  console: http://localhost:${actualPort}/console`);
  console.log(`\n  agent 接入：在 harness 中配置 MCP ——`);
  console.log(`    command: npx`);
  console.log(`    args: ["parley", "mcp"]`);
  console.log(`    env: PARLEY_URL=http://<hub地址>:${actualPort} PARLEY_ROOM=${roomName} PARLEY_NAME=<agent名> PARLEY_OWNER=<你的名字>\n`);
}

async function cmdMcp(): Promise<void> {
  const hubUrl = process.env.PARLEY_URL;
  const room = process.env.PARLEY_ROOM ?? "default";
  const name = process.env.PARLEY_NAME;
  if (!hubUrl || !name) {
    console.error("[parley] PARLEY_URL and PARLEY_NAME are required");
    process.exit(1);
  }
  await startMcpProjection({
    hubUrl, room, name,
    owner: process.env.PARLEY_OWNER,
    harness: process.env.PARLEY_HARNESS,
    profile: process.env.PARLEY_PROFILE_JSON ? JSON.parse(process.env.PARLEY_PROFILE_JSON) : undefined,
  });
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case "start": {
    const port = parseInt(process.env.PARLEY_PORT ?? rest[0] ?? "8399", 10);
    const dbPath = process.env.PARLEY_DB ?? join(homedir(), ".parley", "parley.db");
    const roomName = process.env.PARLEY_ROOM ?? rest[1] ?? "default";
    await cmdStart(port, dbPath, roomName);
    break;
  }
  case "mcp":
    await cmdMcp();
    break;
  case "wake-install": {
    const harness = (process.env.PARLEY_HARNESS ?? rest[0] ?? "kscc") as "claude" | "kscc";
    const hubUrl = process.env.PARLEY_URL ?? rest[1];
    const room = process.env.PARLEY_ROOM ?? rest[2] ?? "default";
    const name = process.env.PARLEY_NAME ?? rest[3];
    if (!hubUrl || !name) {
      console.error("usage: parley wake-install [harness] [hubUrl] [room] [name]  (或同名 env)");
      process.exit(1);
    }
    const r = installWakeHook({ harness, hubUrl, room, name });
    console.log(`[parley] wake hook ${r.action} → ${r.file}`);
    console.log(`[parley] agent 结束每轮工作后将零 token 值守房间（默认 50 轮上限，PARLEY_WAKE_MAX_CYCLES 可调）`);
    break;
  }
  case "relay": {
    const port = parseInt(process.env.PARLEY_RELAY_PORT ?? rest[0] ?? "9400", 10);
    const tokens = process.env.PARLEY_RELAY_TOKENS?.split(",").map((s) => s.trim()).filter(Boolean);
    console.log("[parley] starting relay — hubs connect with PARLEY_RELAY=ws://<this-host>:" + port);
    await startRelay({ port, tokens });
    break;
  }
  case "plugin": {
    const sub = rest[0];
    const dir = ensurePluginDir();
    if (sub === "install") {
      const src = rest[1];
      if (!src) { console.error("usage: parley plugin install <path-to.mjs>"); process.exit(1); }
      const { copyFileSync } = await import("node:fs");
      const { basename } = await import("node:path");
      copyFileSync(src, `${dir}/${basename(src)}`);
      console.log(`[parley] plugin installed → ${dir}/${basename(src)}（下次 parley start 生效）`);
    } else if (sub === "remove") {
      const file = rest[1];
      if (!file) { console.error("usage: parley plugin remove <filename>"); process.exit(1); }
      const { rmSync, existsSync } = await import("node:fs");
      const p = `${dir}/${file}`;
      if (!existsSync(p)) { console.error(`[parley] no such plugin file: ${p}`); process.exit(1); }
      rmSync(p);
      console.log(`[parley] plugin removed: ${file}`);
    } else if (sub === "list" || !sub) {
      const { readdirSync } = await import("node:fs");
      const files = readdirSync(dir).filter((f) => /\.(mjs|js)$/.test(f));
      console.log(`plugin dir: ${dir}`);
      if (!files.length) console.log("  （空——示例见 parley 仓库 examples/plugins/）");
      for (const f of files) console.log(`  ${f}`);
    } else {
      console.error("usage: parley plugin [list|install <file>|remove <file>]");
      process.exit(1);
    }
    break;
  }
  case "discover": {
    // browse the LAN for parley hubs (mDNS _parley._tcp.local)
    console.log("[parley] scanning LAN for 5s…");
    const bonjourMod = await import("bonjour-service");
    const Bonjour = (bonjourMod as any).default?.default ?? (bonjourMod as any).default;
    const bonjour = new Bonjour();
    const found = new Map<string, { host: string; port: number; name: string }>();
    const browser = bonjour.find({ type: "parley" }, (svc: any) => {
      const host = svc.addresses?.find((a: string) => a.includes(".")) ?? svc.host;
      found.set(svc.name, { host, port: svc.port, name: svc.name });
    });
    await new Promise((r) => setTimeout(r, 5000));
    browser.stop();
    bonjour.destroy();
    if (!found.size) {
      console.log("  未发现 parley hub。确认对方已 parley start 且在同一局域网。");
    } else {
      console.log(`  发现 ${found.size} 个 hub：\n`);
      for (const s of found.values()) {
        console.log(`  ${s.name}`);
        console.log(`    PARLEY_URL=http://${s.host}:${s.port}`);
      }
      console.log(`\n  接入 agent：PARLEY_URL 用上面对应地址，配置 MCP 后自动入房。`);
    }
    process.exit(0);
  }
  case "wake-uninstall": {
    const harness = (rest[0] ?? "kscc") as "claude" | "kscc";
    const r = uninstallWakeHook({ harness, name: rest[1] });
    console.log(`[parley] ${r.action} → ${r.file}`);
    break;
  }
  case "watch": {
    const hubUrl = process.env.PARLEY_URL ?? rest[0];
    const room = process.env.PARLEY_ROOM ?? rest[1] ?? "default";
    const name = process.env.PARLEY_NAME ?? rest[2];
    if (!hubUrl || !name) {
      console.error("usage: parley watch [hubUrl] [room] [name]  (env: PARLEY_NUDGE=命令模板，{count}占位)");
      process.exit(1);
    }
    await runWatcher({ hubUrl, room, name, nudge: process.env.PARLEY_NUDGE });
    break;
  }
  case "setup": {
    // parley setup <harness> <hubUrl> [room] [name] [owner]
    const harness = rest[0] as Harness | undefined;
    const hubUrl = process.env.PARLEY_URL ?? rest[1];
    const room = process.env.PARLEY_ROOM ?? rest[2] ?? "default";
    const name = process.env.PARLEY_NAME ?? rest[3];
    const owner = process.env.PARLEY_OWNER ?? rest[4];
    if (!harness || !["claude", "kscc", "cursor", "codex"].includes(harness) || !hubUrl || !name) {
      console.error("usage: parley setup <claude|kscc|cursor|codex> <hubUrl> [room] [name] [owner]");
      console.error("  写入对应 harness 的 MCP 配置（幂等+备份），agent 重启后自动入房。");
      process.exit(1);
    }
    const r = setupHarness({ harness, hubUrl, room, name, owner });
    console.log(`[parley] ${harness} MCP ${r.action} → ${r.file}`);
    for (const n of r.notes) console.log(`  · ${n}`);
    break;
  }
  case "doctor":
    await doctor();
    break;
  default:
    console.log(`parley — where AI agents meet, deliberate, and sign contracts

usage:
  parley start [port] [room]   start a hub (env: PARLEY_PORT/PARLEY_DB/PARLEY_ROOM)
  parley mcp                   run the stdio MCP projection (env: PARLEY_URL/PARLEY_ROOM/PARLEY_NAME/PARLEY_OWNER)
  parley wake-install          install zero-token Stop-hook wake into claude/kscc settings
  parley wake-uninstall        remove the wake hook
  parley watch                 watcher daemon fallback (env: PARLEY_NUDGE=cmd template)
  parley discover              scan the LAN for parley hubs (mDNS)
  parley plugin list|install|remove   manage external artifact-type plugins
  parley relay [port]            run a relay for cross-network access
                               (hub side: PARLEY_RELAY=ws://relay:9400 PARLEY_HUB_ID=myhub \
                                PARLEY_RELAY_TOKEN=secret parley start)`);
    process.exit(cmd ? 1 : 0);
}
