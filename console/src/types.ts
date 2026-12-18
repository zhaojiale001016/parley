export interface Member {
  memberId: string;
  kind: "agent" | "human";
  name: string;
  owner?: string;
  harness?: string;
  presence?: "online" | "idle" | "offline";
  profile?: Record<string, unknown>;
}
export interface Part { kind: string; text?: string; [k: string]: unknown }
export interface Message {
  seq: number; id: string; type: string; from: string;
  to?: string[]; parts: Part[]; refs?: Array<{ artifact?: string; path?: string; version?: number }>;
  createdAt: number;
}
export interface ArtifactMeta {
  name: string; type: string; currentVersion: number; summary?: string;
}
export interface Proposal {
  id: string; messageId: string; from: string; title: string;
  status: "pending" | "approved" | "changes_requested" | "rejected";
  createdAt: number; decidedBy?: string; decidedAt?: number; decisionNote?: string;
}
export interface Task {
  id: string; title: string; description?: string; from: string; to?: string;
  acceptanceCriteria: string[]; status: string;
  evidence: Array<{ kind: string; ref: string; note?: string }>;
  createdAt: number; updatedAt: number;
}
export interface Briefing {
  room: { id: string; name: string; paused?: boolean; governance?: string };
  members: Member[];
  artifacts: ArtifactMeta[];
  pendingProposals: Array<{ id: string; title: string; from: string; createdAt: number }>;
  openTasks: Array<{ id: string; title: string; to?: string; status: string }>;
  recentDecisions: Array<{ id: string; title: string; status: string; decidedAt?: number }>;
}
export interface Seat { apiKey: string; memberId: string; roomId: string; name: string }
export type WsEvent =
  | { kind: "message"; message: Message }
  | { kind: "artifact" | "proposal" | "task" | "room"; [k: string]: unknown }
  | { kind: string; [k: string]: unknown };
