/**
 * SQLite storage layer. WAL mode, single-writer process, multi-reader safe (E5-validated).
 * Repository pattern — PostgreSQL adaptation left behind this interface for post-MVP.
 */
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDb(path: string): Database.Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(db: Database.Database): void {
  db.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    governance TEXT NOT NULL DEFAULT 'strict',
    invite_code TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS members (
    member_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    owner TEXT,
    harness TEXT,
    profile TEXT NOT NULL DEFAULT '{}',
    api_key TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    last_active_at INTEGER NOT NULL,
    presence TEXT NOT NULL DEFAULT 'online',
    cursor INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (room_id, member_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    sender TEXT NOT NULL,
    recipients TEXT NOT NULL DEFAULT '[]',
    parts TEXT NOT NULL,
    refs TEXT,
    reply_to TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (room_id, seq)
  );
  CREATE INDEX IF NOT EXISTS idx_messages_room_seq ON messages (room_id, seq);
  CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    current_version INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (room_id, name)
  );
  CREATE TABLE IF NOT EXISTS artifact_versions (
    artifact_id TEXT NOT NULL,
    n INTEGER NOT NULL,
    content TEXT NOT NULL,
    author TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    proposal_ref TEXT,
    summary TEXT,
    PRIMARY KEY (artifact_id, n)
  );
  CREATE TABLE IF NOT EXISTS proposals (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    sender TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    decided_by TEXT,
    decided_at INTEGER,
    decision_note TEXT
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    sender TEXT NOT NULL,
    assignee TEXT NOT NULL,
    acceptance_criteria TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open',
    evidence TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `);
  // incremental migrations for pre-existing databases
  const roomCols = (db.prepare("PRAGMA table_info(rooms)").all() as any[]).map((c) => c.name);
  if (!roomCols.includes("governance")) {
    db.exec("ALTER TABLE rooms ADD COLUMN governance TEXT NOT NULL DEFAULT 'strict'");
  }
  if (!roomCols.includes("invite_code")) {
    db.exec("ALTER TABLE rooms ADD COLUMN invite_code TEXT NOT NULL DEFAULT ''");
  }
  // backfill invite codes for rooms created before the column existed
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const gen = () => Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  for (const r of db.prepare("SELECT id FROM rooms WHERE invite_code = ''").all() as any[]) {
    db.prepare("UPDATE rooms SET invite_code = ? WHERE id = ?").run(gen(), r.id);
  }
}
