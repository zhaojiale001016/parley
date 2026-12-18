#!/usr/bin/env node
// E2 wake hook: reads hook payload from stdin, polls inbox.ndjson for new messages.
// If new messages exist → output block decision with message content injected.
// Logs every invocation with timestamp for latency measurement.
import { readFileSync, appendFileSync, writeFileSync, existsSync } from "node:fs";

const log = (msg) => appendFileSync("hook.log", `${new Date().toISOString()} ${msg}\n`);

let payload = "";
for await (const chunk of process.stdin) payload += chunk;
log(`FIRED payload_len=${payload.length}`);

try {
  const cursorPath = "cursor.txt";
  const cursor = existsSync(cursorPath) ? parseInt(readFileSync(cursorPath, "utf8").trim() || "0", 10) : 0;
  const lines = existsSync("inbox.ndjson")
    ? readFileSync("inbox.ndjson", "utf8").split("\n").filter(Boolean)
    : [];
  const fresh = lines.slice(cursor);
  if (fresh.length > 0) {
    writeFileSync(cursorPath, String(lines.length));
    const msgs = fresh.map((l) => { try { return JSON.parse(l).text ?? l; } catch { return l; } }).join("\n---\n");
    const reason = `[parley 房间有新消息]\n${msgs}\n[/parley] 请处理这些消息。`;
    log(`BLOCK injecting ${fresh.length} msg(s)`);
    process.stdout.write(JSON.stringify({ decision: "block", reason }));
  } else {
    log("ALLOW no new messages");
  }
} catch (e) {
  log(`ERROR ${e.message}`);
}
