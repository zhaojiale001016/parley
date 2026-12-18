import Database from "better-sqlite3";
const id = process.argv[2] ?? "r0";
const db = new Database("room.db", { readonly: true });
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");
let errors = 0, reads = 0, lastCount = 0, anomalies = 0;
const start = Date.now();
const iv = setInterval(() => {
  try {
    const c = db.prepare("SELECT COUNT(*) c FROM messages").get().c;
    reads++;
    if (c < lastCount) { anomalies++; console.error(`[${id}] ANOMALY count went backwards ${lastCount} -> ${c}`); }
    lastCount = c;
  } catch (e) { errors++; console.error(`[${id}] READ ERR:`, e.message); }
  if (Date.now() - start > 62000) {
    clearInterval(iv);
    console.log(`[${id}] READER DONE: ${reads} reads, errors ${errors}, anomalies ${anomalies}, final count ${lastCount}`);
    process.exit(errors + anomalies > 0 ? 1 : 0);
  }
}, 250);
