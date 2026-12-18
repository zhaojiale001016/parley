/**
 * Service layer: all collaboration business logic. Shared by REST routes and
 * the MCP projection. Enforces: auth, pause gate, rate limits, credential
 * hygiene, artifact validation via type plugins, optimistic locking.
 */
import type { Repo } from "../store/repo.js";
import { getArtifactType } from "../plugins/artifacts/index.js";
import type {
  MemberCard, Message, MessageType, Part, AnchorRef, SemanticDiff, RoomBriefing,
} from "../domain/types.js";
import { ParleyError } from "../domain/types.js";

// credential shapes that must never enter a room (Agora-inspired hygiene)
const CREDENTIAL_PATTERNS = [
  /xox[baprs]-[A-Za-z0-9-]+/, /ghp_[A-Za-z0-9]{20,}/, /gho_[A-Za-z0-9]{20,}/,
  /sk-[A-Za-z0-9]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /AKIA[0-9A-Z]{16}/, /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

export function assertNoCredentials(text: string): void {
  for (const p of CREDENTIAL_PATTERNS) {
    if (p.test(text)) throw new ParleyError("credential_detected",
      "message rejected: content matches a credential shape — keys and tokens must never enter the room", 400);
  }
}

// sliding-window rate limiter per member
export class RateLimiter {
  private windows = new Map<string, number[]>();
  constructor(private maxPerWindow: number, private windowMs: number) {}
  check(key: string): void {
    const now = Date.now();
    const arr = (this.windows.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.maxPerWindow)
      throw new ParleyError("rate_limited", `rate limit: max ${this.maxPerWindow} messages per ${this.windowMs / 1000}s`, 429);
    arr.push(now);
    this.windows.set(key, arr);
  }
}

export class CollabService {
  private limiter = new RateLimiter(20, 30_000);

  constructor(private repo: Repo) {}

  auth(roomId: string, apiKeyHeader: string | undefined): MemberCard {
    if (!apiKeyHeader) throw new ParleyError("unauthorized", "missing X-API-Key", 401);
    const member = this.repo.memberByKey(roomId, apiKeyHeader.replace(/^Bearer\s+/i, ""));
    this.repo.touchMember(roomId, member.memberId);
    return member;
  }

  private assertSpeakable(roomId: string, member: MemberCard): void {
    const room = this.repo.getRoom(roomId);
    if (room.paused && member.kind !== "human")
      throw new ParleyError("room_paused", "room is paused by a human — only humans may speak until resumed", 423);
  }

  postMessage(roomId: string, member: MemberCard, input: {
    type: MessageType; text: string; to?: string[]; refs?: AnchorRef[]; replyTo?: string; data?: unknown;
  }): Message {
    this.assertSpeakable(roomId, member);
    this.limiter.check(`${roomId}:${member.memberId}`);
    assertNoCredentials(input.text);
    const parts: Part[] = [{ kind: "text", text: input.text }];
    if (input.data !== undefined) parts.push({ kind: "data", data: input.data });
    const msg = this.repo.postMessage(roomId, {
      type: input.type, from: member.memberId, to: input.to, parts, refs: input.refs, replyTo: input.replyTo,
    });
    this.repo.setCursor(roomId, member.memberId, msg.seq); // author never re-reads own messages
    return msg;
  }

  readMessages(roomId: string, member: MemberCard, opts: {
    afterSeq?: number; limit?: number; types?: MessageType[]; artifactRef?: string; advanceCursor?: boolean;
  } = {}) {
    const msgs = this.repo.readMessages(roomId, opts);
    if (opts.advanceCursor !== false && msgs.length) {
      this.repo.setCursor(roomId, member.memberId, msgs[msgs.length - 1].seq);
    }
    return msgs;
  }

  briefing(roomId: string, member: MemberCard): RoomBriefing {
    return this.repo.assembleBriefing(roomId, member.memberId);
  }

  async putArtifact(roomId: string, member: MemberCard, input: {
    name: string; type: string; content: string; expectedVersion?: number; proposalRef?: string;
  }) {
    this.assertSpeakable(roomId, member);
    assertNoCredentials(input.content);
    const plugin = getArtifactType(input.type);
    const validation = plugin.validate(input.content);
    if (!validation.ok)
      throw new ParleyError("artifact_invalid", `validation failed: ${(validation.errors ?? []).join("; ")}`, 422);
    await this.enforceBreakingGate(roomId, input, plugin);
    const summary = plugin.summarize(input.content, 400);
    return this.repo.putArtifact(roomId, { ...input, author: member.memberId, summary });
  }

  /**
   * 提案审批门禁（设计文档 §6/§7 核心差异化，服务端强制执行）。
   * strict rooms: any update whose semantic diff contains breaking changes must
   * reference an approved proposal — agents cannot break contracts unilaterally,
   * no matter what their instructions say. v1 creation and compatible changes pass freely.
   * Degradation: if the diff engine itself is unavailable (e.g. oasdiff missing),
   * the change is allowed — governance must never block collaboration outright.
   */
  private async enforceBreakingGate(
    roomId: string,
    input: { name: string; type: string; content: string; proposalRef?: string },
    plugin: ReturnType<typeof getArtifactType>,
  ): Promise<void> {
    const room = this.repo.getRoom(roomId);
    if (room.governance !== "strict" || !plugin.diff) return;
    let current;
    try { current = this.repo.getArtifactVersion(roomId, input.name); } catch { return; } // v1 creation
    let diff: SemanticDiff;
    try {
      diff = await plugin.diff(current.content, input.content);
    } catch {
      return; // diff engine unavailable — degrade open, never hard-block
    }
    if (!diff.breaking.length) return;
    if (input.proposalRef) {
      const proposals = this.repo.listProposals(roomId);
      const p = proposals.find((x) => x.id === input.proposalRef || x.messageId === input.proposalRef);
      if (p?.status === "approved") return;
      if (p) throw new ParleyError("breaking_gate",
        `proposal ${input.proposalRef} is ${p.status}, not approved — wait for a human decision`, 403);
    }
    const detail = diff.breaking.slice(0, 5).map((b) => `[${b.rule}] ${b.operation ?? ""} ${b.text}`.trim()).join("; ");
    throw new ParleyError("breaking_gate",
      `breaking changes rejected by governance gate (${diff.breaking.length} detected: ${detail}). ` +
      `Flow: parley_propose the change → wait for human approval → retry with proposalRef=<提案id>.`, 403);
  }

  /**
   * Incremental edit via RFC 6902 JSON Patch (fast-json-patch, MIT — 能借不造).
   * Avoids re-sending full contract documents for small changes (observed pain:
   * agents spending minutes re-serializing large openapi specs).
   */
  async patchArtifact(roomId: string, member: MemberCard, input: {
    name: string; patch: unknown[]; expectedVersion?: number; proposalRef?: string;
  }) {
    this.assertSpeakable(roomId, member);
    const current = this.repo.getArtifactVersion(roomId, input.name); // 404 if missing
    if (input.expectedVersion !== undefined && input.expectedVersion !== current.n)
      throw new ParleyError("version_conflict",
        `expected v${input.expectedVersion} but current is v${current.n} — re-read and rebase your patch`, 409);
    if (!["openapi", "json-schema"].includes(current.type))
      throw new ParleyError("patch_unsupported", `patch is only supported for JSON artifact types, not ${current.type}`, 400);
    const jp = (await import("fast-json-patch")).default as typeof import("fast-json-patch");
    let doc: unknown;
    try { doc = JSON.parse(current.content); } catch {
      throw new ParleyError("artifact_corrupt", "stored content is not valid JSON", 500);
    }
    let result;
    try {
      result = jp.applyPatch(structuredClone(doc) as any, input.patch as any, true, false);
    } catch (e) {
      throw new ParleyError("patch_invalid", `json patch failed: ${(e as Error).message}`, 422);
    }
    const content = JSON.stringify(result.newDocument, null, 2);
    const out = await this.putArtifact(roomId, member, {
      name: input.name, type: current.type, content,
      expectedVersion: current.n, proposalRef: input.proposalRef,
    });
    return out;
  }

  async diffArtifact(roomId: string, name: string, fromN: number, toN: number): Promise<SemanticDiff> {
    const v1 = this.repo.getArtifactVersion(roomId, name, fromN);
    const v2 = this.repo.getArtifactVersion(roomId, name, toN);
    const plugin = getArtifactType(v1.type);
    if (!plugin.diff) throw new ParleyError("diff_unsupported", `type ${v1.type} has no diff capability`, 400);
    return plugin.diff(v1.content, v2.content);
  }

  propose(roomId: string, member: MemberCard, input: { title: string; text: string; refs?: AnchorRef[] }) {
    const msg = this.postMessage(roomId, member, { type: "proposal", text: input.text, refs: input.refs });
    return this.repo.createProposal(roomId, { messageId: msg.id, from: member.memberId, title: input.title });
  }

  decide(roomId: string, member: MemberCard, proposalId: string, input: {
    status: "approved" | "changes_requested" | "rejected"; note?: string;
  }) {
    if (member.kind !== "human")
      throw new ParleyError("human_required", "only humans may decide proposals", 403);
    const proposal = this.repo.decideProposal(roomId, proposalId, {
      status: input.status, decidedBy: member.memberId, note: input.note,
    });
    // decision message wakes waiting agents
    this.repo.postMessage(roomId, {
      type: "decision",
      from: member.memberId,
      to: [proposal.from],
      parts: [{ kind: "text", text: `提案「${proposal.title}」${input.status === "approved" ? "已通过 ✅" : input.status === "rejected" ? "已驳回 ✕" : "需要修改 ✎"}${input.note ? `：${input.note}` : ""}` }],
    });
    return proposal;
  }
}
