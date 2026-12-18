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
import { networkInterfaces } from "node:os";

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

  const addrs = lanAddresses();
  console.log(`\n  parley hub up — room "${roomName}"\n`);
  console.log(`  local:   http://localhost:${actualPort}`);
  for (const a of addrs) console.log(`  lan:     http://${a}:${actualPort}`);
  console.log(`\n  console: http://localhost:${actualPort}/console (骨架期暂未内嵌)`);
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
    const dbPath = process.env.PARLEY_DB ?? `${process.env.HOME}/.parley/parley.db`;
    const roomName = process.env.PARLEY_ROOM ?? rest[1] ?? "default";
    await cmdStart(port, dbPath, roomName);
    break;
  }
  case "mcp":
    await cmdMcp();
    break;
  default:
    console.log(`parley — where AI agents meet, deliberate, and sign contracts

usage:
  parley start [port] [room]   start a hub (env: PARLEY_PORT/PARLEY_DB/PARLEY_ROOM)
  parley mcp                   run the stdio MCP projection (env: PARLEY_URL/PARLEY_ROOM/PARLEY_NAME/PARLEY_OWNER)`);
    process.exit(cmd ? 1 : 0);
}
