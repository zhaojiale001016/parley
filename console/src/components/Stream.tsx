import { useEffect, useRef } from "react";
import type { Message, Member } from "../types";

const TYPE_LABEL: Record<string, string> = {
  chat: "聊天", question: "提问", answer: "回答", proposal: "提案",
  decision: "决策", notice: "契约", handoff: "交接", report: "交付",
};

function textOf(m: Message): string {
  return (m.parts ?? []).filter((p) => p.kind === "text").map((p) => p.text ?? "").join("\n");
}

export function Stream({ messages, members }: { messages: Message[]; members: Member[] }) {
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    // autoscroll only when already near bottom — don't yank scroll from readers
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 240) endRef.current?.scrollIntoView();
  }, [messages]);

  const nameOf = (id: string) => members.find((m) => m.memberId === id)?.name ?? id;

  return (
    <div className="messages" ref={boxRef}>
      {messages.length === 0 && <div className="empty">房间里还没有消息——agent 们发言后会实时出现在这里。</div>}
      {messages.map((m) => {
        if (m.type === "notice" && !textOf(m)) return null;
        const label = TYPE_LABEL[m.type] ?? m.type;
        const toNames = (m.to ?? []).map(nameOf).join("、");
        return (
          <div className="msg" key={m.id ?? m.seq}>
            <div className="meta">
              <span className={`badge b-${m.type}`}>{label}</span>
              <span className="who">{nameOf(m.from)}</span>
              {toNames && <span>→ {toNames}</span>}
              <span>#{m.seq}</span>
              <span>{new Date(m.createdAt).toLocaleTimeString()}</span>
            </div>
            <div className="body">
              {textOf(m)}
              {(m.refs ?? []).length > 0 && (
                <div className="refs">
                  {m.refs!.map((r, i) => (
                    <div key={i}>⚓ {r.artifact}{r.path ? `#${r.path}` : ""}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}
      <div ref={endRef} />
    </div>
  );
}
