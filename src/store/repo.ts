/**
 * Repository: domain operations over SQLite. All multi-write operations are
 * transactional. better-sqlite3 is synchronous — race-safe inside the single
 * hub process; readers in other processes see consistent snapshots (E5).
 */
import type Database from "better-sqlite3";
import { randomUUID, createHash } from "node:crypto";
import type {
  Artifact, ArtifactVersion, MemberCard, Message, MessageType, Part, AnchorRef,
  Proposal, ProposalStatus, Room, Task, TaskStatus, RoomBriefing, ParleyError as PE,
} from "../domain/types.js";
import { ParleyError } from "../domain/types.js";

function now(): number { return Date.now(); }
function id(): string { return randomUUID(); }
export function apiKey(): string { return "pry_" + createHash("sha256").update(randomUUID()).digest("hex").slice(0, 32); }

export class Repo {
  constructor(private db: Database.Database) {}

  // ---------- rooms ----------
  createRoom(name: string, governance: "strict" | "open" = "strict"): Room {
    const invite = Array.from({ length: 6 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[Math.floor(Math.random() * 31)]).join("");
    const room: Room = { id: id(), name, createdAt: now(), paused: false, governance, inviteCode: invite };
    this.db.prepare("INSERT INTO rooms (id, name, created_at, paused, governance, invite_code) VALUES (?, ?, ?, 0, ?, ?)")
      .run(room.id, room.name, room.createdAt, governance, invite);
    return room;
  }

  getRoom(roomId: string): Room {
    const r = this.db.prepare("SELECT * FROM rooms WHERE id = ?").get(roomId) as any;
    if (!r) throw new ParleyError("room_not_found", `room ${roomId} not found`, 404);
    return { id: r.id, name: r.name, createdAt: r.created_at, paused: !!r.paused, governance: r.governance ?? "strict", inviteCode: r.invite_code ?? "" };
  }

  listRooms(): Room[] {
    return (this.db.prepare("SELECT * FROM rooms ORDER BY created_at").all() as any[])
      .map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, paused: !!r.paused, governance: r.governance ?? "strict", inviteCode: r.invite_code ?? "" }));
  }

  setPaused(roomId: string, paused: boolean): void {
    this.db.prepare("UPDATE rooms SET paused = ? WHERE id = ?").run(paused ? 1 : 0, roomId);
  }

  // ---------- members ----------
  joinRoom(roomId: string, input: {
    kind: "agent" | "human"; name: string; owner?: string; harness?: string;
    profile?: Record<string, unknown>; memberId?: string;
  }): { member: MemberCard; apiKey: string } {
    this.getRoom(roomId);
    const memberId = input.memberId ?? `${input.name}-${createHash("sha256").update(randomUUID()).digest("hex").slice(0, 6)}`;
    const key = apiKey();
    const t = now();
    const maxSeq = (this.db.prepare("SELECT COALESCE(MAX(seq), 0) m FROM messages WHERE room_id = ?").get(roomId) as any).m;
    this.db.prepare(`INSERT INTO members (member_id, room_id, kind, name, owner, harness, profile, api_key, joined_at, last_active_at, presence, cursor)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online', ?)`)
      .run(memberId, roomId, input.kind, input.name, input.owner ?? null, input.harness ?? null,
        JSON.stringify(input.profile ?? {}), key, t, t, maxSeq);
    return { member: this.getMember(roomId, memberId), apiKey: key };
  }

  getMember(roomId: string, memberId: string): MemberCard {
    const m = this.db.prepare("SELECT * FROM members WHERE room_id = ? AND member_id = ?").get(roomId, memberId) as any;
    if (!m) throw new ParleyError("member_not_found", `member ${memberId} not in room`, 404);
    return this.toMember(m);
  }

  memberByKey(roomId: string, key: string): MemberCard {
    const m = this.db.prepare("SELECT * FROM members WHERE room_id = ? AND api_key = ?").get(roomId, key) as any;
    if (!m) throw new ParleyError("unauthorized", "invalid api key", 401);
    return this.toMember(m);
  }

  listMembers(roomId: string): MemberCard[] {
    return (this.db.prepare("SELECT * FROM members WHERE room_id = ? ORDER BY joined_at").all(roomId) as any[])
      .map((m) => this.toMember(m));
  }

  touchMember(roomId: string, memberId: string): void {
    this.db.prepare("UPDATE members SET last_active_at = ? WHERE room_id = ? AND member_id = ?")
      .run(now(), roomId, memberId);
  }

  setCursor(roomId: string, memberId: string, cursor: number): void {
    this.db.prepare("UPDATE members SET cursor = MAX(cursor, ?) WHERE room_id = ? AND member_id = ?")
      .run(cursor, roomId, memberId);
  }

  getCursor(roomId: string, memberId: string): number {
    const r = this.db.prepare("SELECT cursor FROM members WHERE room_id = ? AND member_id = ?").get(roomId, memberId) as any;
    return r?.cursor ?? 0;
  }

  private toMember(m: any): MemberCard {
    // presence derived at read time: active <2min = online, <10min = idle, else offline
    const idleMs = Date.now() - m.last_active_at;
    const presence = idleMs < 2 * 60_000 ? "online" : idleMs < 10 * 60_000 ? "idle" : "offline";
    return {
      memberId: m.member_id, kind: m.kind, name: m.name, owner: m.owner ?? undefined,
      harness: m.harness ?? undefined, profile: JSON.parse(m.profile),
      joinedAt: m.joined_at, lastActiveAt: m.last_active_at, presence,
    };
  }

  // ---------- messages ----------
  postMessage(roomId: string, input: {
    type: MessageType; from: string; to?: string[]; parts: Part[];
    refs?: AnchorRef[]; replyTo?: string;
  }): Message {
    const tx = this.db.transaction(() => {
      const seqRow = this.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM messages WHERE room_id = ?").get(roomId) as any;
      const msg: Message = {
        id: id(), roomId, seq: seqRow.next, type: input.type, from: input.from,
        to: input.to ?? [], parts: input.parts, refs: input.refs, replyTo: input.replyTo, createdAt: now(),
      };
      this.db.prepare(`INSERT INTO messages (id, room_id, seq, type, sender, recipients, parts, refs, reply_to, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(msg.id, roomId, msg.seq, msg.type, msg.from, JSON.stringify(msg.to),
          JSON.stringify(msg.parts), msg.refs ? JSON.stringify(msg.refs) : null, msg.replyTo ?? null, msg.createdAt);
      return msg;
    });
    return tx();
  }

  readMessages(roomId: string, opts: {
    afterSeq?: number; limit?: number; types?: MessageType[]; artifactRef?: string;
  } = {}): Message[] {
    const after = opts.afterSeq ?? 0;
    const limit = Math.min(opts.limit ?? 100, 500);
    let rows = this.db.prepare(
      "SELECT * FROM messages WHERE room_id = ? AND seq > ? ORDER BY seq LIMIT ?"
    ).all(roomId, after, limit) as any[];
    let msgs = rows.map((r) => this.toMessage(r));
    if (opts.types?.length) msgs = msgs.filter((m) => opts.types!.includes(m.type));
    if (opts.artifactRef) msgs = msgs.filter((m) => m.refs?.some((r) => r.artifact === opts.artifactRef));
    return msgs;
  }

  private toMessage(r: any): Message {
    return {
      id: r.id, roomId: r.room_id, seq: r.seq, type: r.type, from: r.sender,
      to: JSON.parse(r.recipients), parts: JSON.parse(r.parts),
      refs: r.refs ? JSON.parse(r.refs) : undefined, replyTo: r.reply_to ?? undefined, createdAt: r.created_at,
    };
  }

  // ---------- artifacts ----------
  putArtifact(roomId: string, input: {
    name: string; type: string; content: string; author: string;
    expectedVersion?: number; proposalRef?: string; summary?: string;
  }): { artifact: Artifact; version: ArtifactVersion } {
    const tx = this.db.transaction(() => {
      const existing = this.db.prepare("SELECT * FROM artifacts WHERE room_id = ? AND name = ?").get(roomId, input.name) as any;
      const t = now();
      let artifactId: string;
      let nextN: number;
      if (!existing) {
        if (input.expectedVersion !== undefined && input.expectedVersion !== 0)
          throw new ParleyError("version_conflict", `artifact does not exist; expectedVersion ${input.expectedVersion} invalid`, 409);
        artifactId = id();
        nextN = 1;
        this.db.prepare("INSERT INTO artifacts (id, room_id, name, type, current_version, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)")
          .run(artifactId, roomId, input.name, input.type, input.author, t, t);
      } else {
        artifactId = existing.id;
        if (existing.type !== input.type)
          throw new ParleyError("type_immutable", `artifact type cannot change (${existing.type} → ${input.type})`, 400);
        if (input.expectedVersion !== undefined && input.expectedVersion !== existing.current_version)
          throw new ParleyError("version_conflict",
            `expectedVersion ${input.expectedVersion} != current ${existing.current_version}`, 409);
        nextN = existing.current_version + 1;
      }
      this.db.prepare("INSERT INTO artifact_versions (artifact_id, n, content, author, created_at, proposal_ref, summary) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(artifactId, nextN, input.content, input.author, t, input.proposalRef ?? null, input.summary ?? null);
      this.db.prepare("UPDATE artifacts SET current_version = ?, updated_at = ? WHERE id = ?").run(nextN, t, artifactId);
      // retention: keep latest 10 versions
      this.db.prepare("DELETE FROM artifact_versions WHERE artifact_id = ? AND n <= ?").run(artifactId, nextN - 10);
      return {
        artifact: this.getArtifact(roomId, input.name),
        version: { n: nextN, content: input.content, author: input.author, createdAt: t, proposalRef: input.proposalRef, summary: input.summary },
      };
    });
    return tx();
  }

  getArtifact(roomId: string, name: string): Artifact {
    const a = this.db.prepare("SELECT * FROM artifacts WHERE room_id = ? AND name = ?").get(roomId, name) as any;
    if (!a) throw new ParleyError("artifact_not_found", `artifact ${name} not found`, 404);
    return {
      id: a.id, roomId: a.room_id, name: a.name, type: a.type, currentVersion: a.current_version,
      createdBy: a.created_by, createdAt: a.created_at, updatedAt: a.updated_at,
    };
  }

  getArtifactVersion(roomId: string, name: string, n?: number): ArtifactVersion & { type: string } {
    const a = this.getArtifact(roomId, name);
    const version = n ?? a.currentVersion;
    const v = this.db.prepare("SELECT * FROM artifact_versions WHERE artifact_id = ? AND n = ?").get(a.id, version) as any;
    if (!v) throw new ParleyError("version_not_found", `version ${version} of ${name} not found (retention: 10)`, 404);
    return { n: v.n, content: v.content, author: v.author, createdAt: v.created_at, proposalRef: v.proposal_ref ?? undefined, summary: v.summary ?? undefined, type: a.type };
  }

  listArtifacts(roomId: string): Artifact[] {
    return (this.db.prepare("SELECT * FROM artifacts WHERE room_id = ? ORDER BY name").all(roomId) as any[])
      .map((a) => ({
        id: a.id, roomId: a.room_id, name: a.name, type: a.type, currentVersion: a.current_version,
        createdBy: a.created_by, createdAt: a.created_at, updatedAt: a.updated_at,
      }));
  }

  // ---------- proposals ----------
  createProposal(roomId: string, input: { messageId: string; from: string; title: string }): Proposal {
    const p: Proposal = {
      id: id(), roomId, messageId: input.messageId, from: input.from, title: input.title,
      status: "pending", createdAt: now(),
    };
    this.db.prepare("INSERT INTO proposals (id, room_id, message_id, sender, title, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)")
      .run(p.id, roomId, p.messageId, p.from, p.title, p.createdAt);
    return p;
  }

  decideProposal(roomId: string, proposalId: string, input: {
    status: Exclude<ProposalStatus, "pending">; decidedBy: string; note?: string;
  }): Proposal {
    const tx = this.db.transaction(() => {
      const p = this.getProposal(roomId, proposalId);
      if (p.status !== "pending") throw new ParleyError("already_decided", `proposal already ${p.status}`, 409);
      this.db.prepare("UPDATE proposals SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?")
        .run(input.status, input.decidedBy, now(), input.note ?? null, proposalId);
      return this.getProposal(roomId, proposalId);
    });
    return tx();
  }

  getProposal(roomId: string, proposalId: string): Proposal {
    const p = this.db.prepare("SELECT * FROM proposals WHERE room_id = ? AND id = ?").get(roomId, proposalId) as any;
    if (!p) throw new ParleyError("proposal_not_found", `proposal ${proposalId} not found`, 404);
    return this.toProposal(p);
  }

  listProposals(roomId: string, status?: ProposalStatus): Proposal[] {
    const rows = status
      ? this.db.prepare("SELECT * FROM proposals WHERE room_id = ? AND status = ? ORDER BY created_at DESC").all(roomId, status)
      : this.db.prepare("SELECT * FROM proposals WHERE room_id = ? ORDER BY created_at DESC").all(roomId);
    return (rows as any[]).map((p) => this.toProposal(p));
  }

  private toProposal(p: any): Proposal {
    return {
      id: p.id, roomId: p.room_id, messageId: p.message_id, from: p.sender, title: p.title,
      status: p.status, createdAt: p.created_at, decidedBy: p.decided_by ?? undefined,
      decidedAt: p.decided_at ?? undefined, decisionNote: p.decision_note ?? undefined,
    };
  }

  // ---------- tasks ----------
  createTask(roomId: string, input: {
    title: string; description?: string; from: string; to?: string; acceptanceCriteria?: string[];
  }): Task {
    const t = now();
    const task: Task = {
      id: id(), roomId, title: input.title, description: input.description, from: input.from, to: input.to,
      acceptanceCriteria: input.acceptanceCriteria ?? [], status: "open", evidence: [], createdAt: t, updatedAt: t,
    };
    this.db.prepare("INSERT INTO tasks (id, room_id, title, description, sender, assignee, acceptance_criteria, status, evidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', '[]', ?, ?)")
      .run(task.id, roomId, task.title, task.description ?? null, task.from, task.to ?? "",
        JSON.stringify(task.acceptanceCriteria), t, t);
    return task;
  }

  updateTask(roomId: string, taskId: string, input: {
    status?: TaskStatus; evidence?: { kind: string; ref: string; note?: string }[];
  }): Task {
    const task = this.getTask(roomId, taskId);
    const evidence = input.evidence ? [...task.evidence, ...input.evidence] : task.evidence;
    this.db.prepare("UPDATE tasks SET status = ?, evidence = ?, updated_at = ? WHERE id = ?")
      .run(input.status ?? task.status, JSON.stringify(evidence), now(), taskId);
    return this.getTask(roomId, taskId);
  }

  getTask(roomId: string, taskId: string): Task {
    const t = this.db.prepare("SELECT * FROM tasks WHERE room_id = ? AND id = ?").get(roomId, taskId) as any;
    if (!t) throw new ParleyError("task_not_found", `task ${taskId} not found`, 404);
    return this.toTask(t);
  }

  listTasks(roomId: string, opts: { status?: TaskStatus[]; assignee?: string } = {}): Task[] {
    let rows = this.db.prepare("SELECT * FROM tasks WHERE room_id = ? ORDER BY created_at DESC").all(roomId) as any[];
    let tasks = rows.map((t) => this.toTask(t));
    if (opts.status?.length) tasks = tasks.filter((t) => opts.status!.includes(t.status));
    if (opts.assignee) tasks = tasks.filter((t) => t.to === opts.assignee);
    return tasks;
  }

  private toTask(t: any): Task {
    return {
      id: t.id, roomId: t.room_id, title: t.title, description: t.description ?? undefined,
      from: t.sender, to: t.assignee || undefined, acceptanceCriteria: JSON.parse(t.acceptance_criteria),
      status: t.status, evidence: JSON.parse(t.evidence), createdAt: t.created_at, updatedAt: t.updated_at,
    };
  }

  // ---------- briefing assembly (L0) ----------
  assembleBriefing(roomId: string, memberId: string): RoomBriefing {
    const room = this.getRoom(roomId);
    const members = this.listMembers(roomId).map(({ lastActiveAt: _l, ...m }) => m);
    const openTasks = this.listTasks(roomId, { status: ["open", "in_progress", "review"] })
      .map((t) => ({ id: t.id, title: t.title, to: t.to, status: t.status }));
    const pendingProposals = this.listProposals(roomId, "pending")
      .map((p) => ({ id: p.id, title: p.title, from: p.from, createdAt: p.createdAt }));
    const artifacts = this.listArtifacts(roomId).map((a) => {
      let summary: string | undefined;
      try { summary = this.getArtifactVersion(roomId, a.name).summary; } catch { /* no version yet */ }
      return { name: a.name, type: a.type, currentVersion: a.currentVersion, summary };
    });
    const recentDecisions = this.listProposals(roomId)
      .filter((p) => p.status !== "pending").slice(0, 5)
      .map((p) => ({ id: p.id, title: p.title, status: p.status, decidedAt: p.decidedAt }));
    const cursor = this.getCursor(roomId, memberId);
    const unread = this.db.prepare("SELECT COUNT(*) c FROM messages WHERE room_id = ? AND seq > ?").get(roomId, cursor) as any;
    return {
      room: { id: room.id, name: room.name, paused: room.paused },
      members, openTasks, pendingProposals, artifacts, recentDecisions,
      yourCursor: cursor, unreadCount: unread.c,
    };
  }
}
