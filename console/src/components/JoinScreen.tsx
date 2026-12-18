import { useState } from "react";
import { joinRoom } from "../api";
import type { Seat } from "../types";

export function JoinScreen({ roomId, roomName, needInvite, onJoined }: {
  roomId: string; roomName: string; needInvite: boolean;
  onJoined: (seat: Seat) => void;
}) {
  const [name, setName] = useState("");
  const [invite, setInvite] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) { setErr("输入你的名字"); return; }
    setBusy(true); setErr("");
    try {
      const seat = await joinRoom(roomId, name.trim(), invite.trim() || undefined);
      onJoined(seat);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="join-screen">
      <div className="join-card">
        <h1>Parley <span>控制台</span></h1>
        <div className="sub">以人类身份加入房间「{roomName}」——审批提案、观察协作、随时急停。</div>
        <label>你的名字</label>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void submit()} placeholder="张三" />
        {needInvite && (<>
          <label>房间邀请码（远程入房必填，向房间所有者索取）</label>
          <input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="6 位邀请码" />
        </>)}
        <button disabled={busy} onClick={() => void submit()}>{busy ? "加入中…" : "加入房间"}</button>
        {err && <div className="err">{err}</div>}
      </div>
    </div>
  );
}
