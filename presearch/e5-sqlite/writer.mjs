import Database from "better-sqlite3";
const db = new Database("room.db");
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");
db.exec("CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER, body TEXT, ts INTEGER)");
const insert = db.prepare("INSERT INTO messages (seq, body, ts) VALUES (?, ?, ?)");
let seq = 0, errors = 0;
const start = Date.now();
const iv = setInterval(() => {
  for (let i = 0; i < 20; i++) {
    try { insert.run(seq++, `msg-${seq}`, Date.now()); }
    catch (e) { errors++; console.error("WRITE ERR:", e.message); }
  }
  if (Date.now() - start > 60000) {
    clearInterval(iv);
    const count = db.prepare("SELECT COUNT(*) c FROM messages").get().c;
    console.log(`WRITER DONE: wrote seq up to ${seq}, table count ${count}, errors ${errors}`);
    db.close();
    process.exit(errors > 0 ? 1 : 0);
  }
}, 1000);
