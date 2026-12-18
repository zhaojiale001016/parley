#!/usr/bin/env node
// Long-polling variant: poll inbox every 1s for up to 25s inside the hook.
// Inject immediately when message detected. Zero model tokens burned while waiting.
import { readFileSync, appendFileSync, writeFileSync, existsSync } from "node:fs";

const log = (msg) => appendFileSync("hook_lp.log", `${new Date().toISOString()} ${msg}\n`);
const POLL_MS = 1000;
const BUDGET_MS = 110000;

let payload = "";
for await (const chunk of process.stdin) payload += chunk;
const start = Date.now();
log(`FIRED long-poll start`);

const readFresh = () => {
  const cursor = existsSync("cursor.txt") ? parseInt(readFileSync("cursor.txt", "utf8").trim() || "0", 10) : 0;
  const lines = existsSync("inbox.ndjson") ? readFileSync("inbox.ndjson", "utf8").split("\n").filter(Boolean) : [];
  return { cursor, lines, fresh: lines.slice(cursor) };
};

while (Date.now() - start < BUDGET_MS) {
  const { lines, fresh } = readFresh();
  if (fresh.length > 0) {
    writeFileSync("cursor.txt", String(lines.length));
    const msgs = fresh.map((l) => { try { return JSON.parse(l).text ?? l; } catch { return l; } }).join("\n---\n");
    const elapsed = Date.now() - start;
    log(`BLOCK after ${elapsed}ms, injecting ${fresh.length} msg(s)`);
    process.stdout.write(JSON.stringify({ decision: "block", reason: `[parley 房间有新消息]\n${msgs}\n[/parley] 请处理这些消息。` }));
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, POLL_MS));
}
log(`ALLOW after ${Date.now() - start}ms budget exhausted`);
