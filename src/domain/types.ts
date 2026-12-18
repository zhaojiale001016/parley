/**
 * Parley domain model — typed collaboration objects.
 *
 * Design doc: 02-方案设计.md §4.2 — the room is not "chat + attachments",
 * it is a collaboration database with a chat view.
 * Vocabulary aligned with A2A (Task/Message/Artifact/Part) where possible.
 */

// ---------- Part (A2A-aligned content container) ----------
export type Part =
  | { kind: "text"; text: string }
  | { kind: "data"; data: unknown; mimeType?: string }
  | { kind: "file"; uri?: string; bytes?: string; mimeType?: string; name?: string };

// ---------- Anchor reference: discussion pinned to a structured location ----------
export interface AnchorRef {
  artifact: string;        // artifact name, e.g. "refund-api"
  version?: number;        // specific version (default: current at read time)
  path?: string;           // type-specific location, e.g. JSON pointer "/paths/~1refund/post" or markdown section
  note?: string;           // human-readable hint of what is referenced
}

// ---------- Member / project card ----------
export type MemberKind = "agent" | "human";

/**
 * Extensible profile card. Coding-scenario fields (stack/branch/endpoint) live in
 * the generic `profile` map — the kernel makes no coding assumptions (§8.0 discipline).
 */
export interface MemberCard {
  memberId: string;
  kind: MemberKind;
  name: string;               // display name, e.g. "backend-agent" or "张三"
  owner?: string;             // the human this agent represents (agents only)
  harness?: string;           // claude-code / codex / cursor / opencode / ... (agents only)
  profile: Record<string, unknown>; // extensible: role/domain/stack/branch/localEndpoint/apiDoc/capabilities/concerns...
  joinedAt: number;
  lastActiveAt: number;
  presence: "online" | "idle" | "offline";
}

// ---------- Message ----------
export type MessageType =
  | "chat"
  | "question"
  | "answer"
  | "proposal"
  | "decision"
  | "handoff"
  | "report"
  | "notice";

export interface Message {
  id: string;
  roomId: string;
  seq: number;                 // room-scoped monotonic sequence — the cursor unit
  type: MessageType;
  from: string;                // memberId
  to: string[];                // @mentions (memberIds); empty = broadcast
  parts: Part[];
  refs?: AnchorRef[];          // structured anchors this message is pinned to
  replyTo?: string;            // message id (answers reference their question)
  createdAt: number;
}

// ---------- Artifact (typed, versioned) ----------
export interface ArtifactVersion {
  n: number;
  content: string;
  author: string;              // memberId
  createdAt: number;
  proposalRef?: string;        // which proposal produced this version (traceability)
  summary?: string;            // plugin-generated low-token summary
}

export interface Artifact {
  id: string;
  roomId: string;
  name: string;                // room-scoped unique, e.g. "refund-api"
  type: string;                // registered type plugin id: openapi / markdown / json-schema / ...
  currentVersion: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

// ---------- Proposal / Decision (human gate) ----------
export type ProposalStatus = "pending" | "approved" | "changes_requested" | "rejected";

export interface Proposal {
  id: string;
  roomId: string;
  messageId: string;           // the proposal-typed message carrying the payload
  from: string;
  title: string;
  status: ProposalStatus;
  createdAt: number;
  decidedBy?: string;          // human memberId
  decidedAt?: number;
  decisionNote?: string;
}

// ---------- Task ----------
export type TaskStatus = "open" | "in_progress" | "review" | "done" | "rejected";

export interface Task {
  id: string;
  roomId: string;
  title: string;
  description?: string;
  from: string;
  to?: string;                 // assignee memberId (agent or human); empty = unassigned broadcast
  acceptanceCriteria: string[];
  status: TaskStatus;
  evidence: { kind: string; ref: string; note?: string }[];  // commit SHA / artifact version / message id
  createdAt: number;
  updatedAt: number;
}

// ---------- Room ----------
export interface Room {
  id: string;
  name: string;
  createdAt: number;
  paused: boolean;             // emergency stop: only humans may speak (423)
  /** strict: breaking artifact changes require an approved proposal; open: no gate */
  governance: "strict" | "open";
  inviteCode: string;          // required for joins arriving via relay
}

// ---------- Semantic diff (artifact type plugin output) ----------
export interface SemanticDiffItem {
  rule: string;
  level: "error" | "warning" | "info";
  path?: string;
  operation?: string;
  text: string;
}

export interface SemanticDiff {
  breaking: SemanticDiffItem[];      // error+warning under Parley's conservative stance
  compatible: SemanticDiffItem[];    // info
  summary: string;
}

// ---------- Artifact type plugin contract ----------
export interface ValidationResult {
  ok: boolean;
  errors?: string[];
}

export interface ArtifactTypePlugin {
  type: string;
  validate(content: string): ValidationResult;
  summarize(content: string, tokenBudget: number): string;
  diff?(v1: string, v2: string): Promise<SemanticDiff> | SemanticDiff;
  /** machine-readable anchors the plugin can resolve, for refs validation */
  resolveAnchor?(content: string, path: string): string | null;
}

// ---------- L0 briefing (assembled, never raw history) ----------
export interface RoomBriefing {
  room: { id: string; name: string; paused: boolean };
  members: Omit<MemberCard, "lastActiveAt">[];
  openTasks: Pick<Task, "id" | "title" | "to" | "status">[];
  pendingProposals: Pick<Proposal, "id" | "title" | "from" | "createdAt">[];
  artifacts: { name: string; type: string; currentVersion: number; summary?: string }[];
  recentDecisions: { id: string; title: string; status: ProposalStatus; decidedAt?: number }[];
  yourCursor: number;
  unreadCount: number;
}

// ---------- errors ----------
export class ParleyError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
    this.name = "ParleyError";
  }
}
