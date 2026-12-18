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

  putArtifact(roomId: string, member: MemberCard, input: {
    name: string; type: string; content: string; expectedVersion?: number; proposalRef?: string;
  }) {
    this.assertSpeakable(roomId, member);
    assertNoCredentials(input.content);
    const plugin = getArtifactType(input.type);
    const validation = plugin.validate(input.content);
    if (!validation.ok)
      throw new ParleyError("artifact_invalid", `validation failed: ${(validation.errors ?? []).join("; ")}`, 422);
    const summary = plugin.summarize(input.content, 400);
    return this.repo.putArtifact(roomId, { ...input, author: member.memberId, summary });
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
