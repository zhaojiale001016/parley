import { useState } from "react";

export function Composer({ onSend, disabled }: { onSend: (text: string) => Promise<void>; disabled?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try { await onSend(text.trim()); setText(""); }
    finally { setBusy(false); }
  };
  return (
    <div className="composer">
      <input value={text} disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void send()}
        placeholder={disabled ? "房间已急停（人类仍可发言）" : "以人类身份发言…"} />
      <button disabled={busy || !text.trim()} onClick={() => void send()}>发送</button>
    </div>
  );
}
