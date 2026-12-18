import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Api, connectWs, listRooms, loadSeat } from "./api";
import type { Briefing, Message, Proposal, Seat, Task, WsEvent } from "./types";
import { JoinScreen } from "./components/JoinScreen";
import { Stream } from "./components/Stream";
import { Composer } from "./components/Composer";
import { Sidebar } from "./components/Sidebar";

export function App() {
  const [room, setRoom] = useState<{ id: string; name: string } | null>(null);
  const [roomErr, setRoomErr] = useState("");
  const [seat, setSeat] = useState<Seat | null>(null);
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [wsUp, setWsUp] = useState(false);
  const [needInvite, setNeedInvite] = useState(false);
  const apiRef = useRef<Api | null>(null);

  // resolve target room: ?room=<name|id> or the first room on this hub
  useEffect(() => {
    void (async () => {
      try {
        const rooms = await listRooms();
        if (!rooms.length) { setRoomErr("hub 上还没有房间"); return; }
        const want = new URLSearchParams(location.search).get("room");
        const found = (want && rooms.find((r) => r.name === want || r.id === want)) || rooms[0];
        setRoom(found);
      } catch { setRoomErr("无法连接 hub——确认 parley start 正在运行"); }
    })();
  }, []);

  const refresh = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    try {
      const [b, props, taskList] = await Promise.all([
        api.briefing(),
        api.call<Proposal[]>("GET", "/proposals"),
        api.call<Task[]>("GET", "/tasks"),
      ]);
      setBriefing(b);
      setProposals(props);
      setTasks(taskList.filter((t) => !["done", "rejected"].includes(t.status)));
      const hist = await api.messages(0, 300);
      setMessages((cur) => {
        const seen = new Set(cur.map((m) => m.seq));
        const fresh = hist.messages.filter((m) => !seen.has(m.seq));
        return fresh.length ? [...cur, ...fresh].sort((a, b) => a.seq - b.seq) : cur;
      });
    } catch (e) {
      // expired seat (hub restarted) — drop it so the user rejoins cleanly
      if ((e as Error).message.startsWith("401")) {
        localStorage.removeItem(`parley-seat-${api.roomId}`);
        setSeat(null);
        setBriefing(null);
      }
    }
  }, []);

  // adopt stored seat once room is known
  useEffect(() => {
    if (!room || seat) return;
    const stored = loadSeat(room.id);
    if (stored) setSeat(stored);
  }, [room, seat]);

  // wire api + ws once seated
  useEffect(() => {
    if (!seat || !room) return;
    apiRef.current = new Api(room.id, seat.apiKey);
    void refresh();
    const off = connectWs(room.id, (e: WsEvent) => {
      if (e.kind === "message") {
        const msg = (e as { message: Message }).message;
        setMessages((cur) => cur.some((m) => m.seq === msg.seq) ? cur : [...cur, msg].sort((a, b) => a.seq - b.seq));
      }
      // any event may mutate briefing-visible state
      void refresh();
    }, setWsUp);
    return off;
  }, [seat, room, refresh]);

  const joinedElsewhere = useMemo(() => needInvite, [needInvite]);
  void joinedElsewhere;

  if (roomErr) return <div className="join-screen"><div className="join-card"><h1>Parley</h1><div className="err">{roomErr}</div></div></div>;
  if (!room) return <div className="join-screen"><div className="join-card"><h1>Parley <span>控制台</span></h1><div className="sub">连接 hub 中…</div></div></div>;

  if (!seat) {
    return <JoinScreen roomId={room.id} roomName={room.name} needInvite={needInvite}
      onJoined={(s) => setSeat(s)} />;
  }

  const paused = briefing?.room.paused ?? false;
  const exportSnapshot = async () => {
    const api = apiRef.current;
    if (!api) return;
    const text = await api.call<string>("GET", "/export");
    const blob = new Blob([String(text)], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `parley-contextpack-${room.name}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const showInvite = async () => {
    const api = apiRef.current;
    if (!api) return;
    try {
      const data = await api.call<{ inviteCode: string }>("GET", "/invite");
      window.prompt("房间邀请码（远程协作者入房凭证，勿外传公开渠道）:", data.inviteCode);
    } catch (e) { window.alert((e as Error).message); }
  };

  return (
    <div className="shell">
      <header className="bar">
        <h1>Parley <span>·</span> {room.name}</h1>
        <span className={`pill ${wsUp ? "on" : ""}`}>{wsUp ? "实时连接" : "重连中…"}</span>
        {paused && <span className="pill paused">已急停</span>}
        <span className="pill">{briefing?.room.governance === "open" ? "开放治理" : "严格治理"}</span>
        <div className="spacer" />
        <button className="ghost small" onClick={() => void showInvite()}>邀请码</button>
        <button className="ghost small" onClick={() => void exportSnapshot()}>导出快照</button>
        {paused
          ? <button className="small approve" onClick={() => void apiRef.current?.call("POST", "/resume").then(refresh)}>恢复</button>
          : <button className="small danger" onClick={() => { if (window.confirm("急停：所有 agent 发言将被拒绝（人类不受影响）。继续？")) void apiRef.current?.call("POST", "/pause").then(refresh); }}>急停</button>}
      </header>
      <main className="layout">
        <div className="stream">
          <Stream messages={messages} members={briefing?.members ?? []} />
          <Composer disabled={false} onSend={async (text) => {
            await apiRef.current?.call("POST", "/messages", { type: "chat", text });
            void refresh();
          }} />
        </div>
        {briefing && <Sidebar api={apiRef.current!} briefing={briefing} messages={messages}
          proposals={proposals} tasks={tasks} members={briefing.members} isHuman onChanged={() => void refresh()} />}
      </main>
    </div>
  );
}
