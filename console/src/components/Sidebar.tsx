import { useState } from "react";
import type { Briefing, Member, Message, Proposal, Task } from "../types";
import { Api } from "../api";
import { ArtifactModal } from "./ArtifactModal";

type Tab = "members" | "artifacts" | "proposals" | "tasks";

function presenceLabel(p?: string): string {
  return p === "online" ? "在线" : p === "idle" ? "静默" : "离线";
}

export function Sidebar({ api, briefing, messages, proposals, tasks, members, isHuman, onChanged }: {
  api: Api; briefing: Briefing; messages: Message[]; proposals: Proposal[]; tasks: Task[];
  members: Member[]; isHuman: boolean; onChanged: () => void;
}) {
  const [tab, setTab] = useState<Tab>("members");
  const [viewer, setViewer] = useState<string | null>(null);
  const pendingCount = proposals.filter((p) => p.status === "pending").length;
  const nameOf = (id?: string) => members.find((m) => m.memberId === id)?.name ?? id ?? "";
  const bodyOf = (p: Proposal): string => {
    const msg = messages.find((m) => m.id === p.messageId);
    return msg ? (msg.parts ?? []).filter((x) => x.kind === "text").map((x) => x.text ?? "").join("\n") : "";
  };

  const decide = async (pid: string, status: string) => {
    const note = status === "changes_requested" ? window.prompt("修改意见：") ?? "" : "";
    try {
      await api.call("POST", `/proposals/${pid}/decide`, { status, note });
      onChanged();
    } catch (e) { window.alert((e as Error).message); }
  };

  return (
    <aside className="side">
      <div className="tabs">
        <button className={tab === "members" ? "active" : ""} onClick={() => setTab("members")}>
          成员<span className="cnt">{briefing.members.length}</span>
        </button>
        <button className={tab === "artifacts" ? "active" : ""} onClick={() => setTab("artifacts")}>
          契约<span className="cnt">{briefing.artifacts.length}</span>
        </button>
        <button className={tab === "proposals" ? "active" : ""} onClick={() => setTab("proposals")}>
          提案{pendingCount > 0 && <span className="cnt attn">{pendingCount}</span>}
        </button>
        <button className={tab === "tasks" ? "active" : ""} onClick={() => setTab("tasks")}>
          任务<span className="cnt">{tasks.length}</span>
        </button>
      </div>
      <div className="side-body">
        {tab === "members" && (
          <section>
            {members.map((m: Member) => (
              <div className="card" key={m.memberId}>
                <div className="nm">
                  <span className={`dot ${m.presence ?? "offline"}`} />
                  {m.name}
                  <span className={`tag ${m.kind === "human" ? "human" : ""}`}>{m.kind === "human" ? "人类" : m.harness ?? "agent"}</span>
                </div>
                <div className="sub">
                  {[m.owner && `所有者 ${m.owner}`, presenceLabel(m.presence)].filter(Boolean).join(" · ")}
                </div>
                {m.profile && Object.keys(m.profile).length > 0 && (
                  <div className="sub">
                    {Object.entries(m.profile).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
        {tab === "artifacts" && (
          <section>
            {briefing.artifacts.length === 0 && <div className="empty">还没有契约</div>}
            {briefing.artifacts.map((a) => (
              <div className="card" key={a.name} style={{ cursor: "pointer" }} onClick={() => setViewer(a.name)}>
                <div className="nm">{a.name} <span className="tag">{a.type}</span> <span className="tag">v{a.currentVersion}</span></div>
                {a.summary && <div className="sub">{a.summary}</div>}
              </div>
            ))}
          </section>
        )}
        {tab === "proposals" && (
          <section>
            {proposals.length === 0 && <div className="empty">还没有提案</div>}
            {proposals.map((p) => (
              <div className="card" key={p.id} style={p.status !== "pending" ? { opacity: .65 } : undefined}>
                <div className="nm">
                  {p.title}
                  {p.status !== "pending" && (
                    <span className="tag">{p.status === "approved" ? "已批准" : p.status === "rejected" ? "已拒绝" : "待修改"}</span>
                  )}
                </div>
                <div className="sub">by {nameOf(p.from)} · {new Date(p.createdAt).toLocaleString()}</div>
                {bodyOf(p) && <div style={{ marginTop: 5, whiteSpace: "pre-wrap" }}>{bodyOf(p)}</div>}
                {p.decisionNote && <div className="sub">批注: {p.decisionNote}</div>}
                {p.status === "pending" && isHuman && (
                  <div className="actions">
                    <button className="small approve" onClick={() => void decide(p.id, "approved")}>批准</button>
                    <button className="small danger" onClick={() => void decide(p.id, "rejected")}>拒绝</button>
                    <button className="small ghost" onClick={() => void decide(p.id, "changes_requested")}>要求修改</button>
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
        {tab === "tasks" && (
          <section>
            {tasks.length === 0 && <div className="empty">没有进行中的任务</div>}
            {tasks.map((t) => (
              <div className="card" key={t.id}>
                <div className="nm">{t.title} <span className="tag">{t.status}</span></div>
                <div className="sub">{nameOf(t.from)} → {t.to ? nameOf(t.to) : "未指派"}</div>
                {t.acceptanceCriteria.length > 0 && (
                  <ul className="crit">
                    {t.acceptanceCriteria.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                )}
                {t.evidence.length > 0 && (
                  <div className="evidence">
                    {t.evidence.map((e, i) => <div key={i}>📎 {e.kind}: {e.ref}{e.note ? ` — ${e.note}` : ""}</div>)}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
      </div>
      {viewer && <ArtifactModal api={api} name={viewer} onClose={() => setViewer(null)} />}
    </aside>
  );
}
