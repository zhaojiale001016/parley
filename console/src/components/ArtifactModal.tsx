import { useEffect, useState } from "react";
import { Api } from "../api";

interface VersionInfo { n: number; summary?: string; author?: string; ts?: number }
interface DiffItem { level: string; text: string; path?: string }

export function ArtifactModal({ api, name, onClose }: { api: Api; name: string; onClose: () => void }) {
  const [versions, setVersions] = useState<VersionInfo[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [content, setContent] = useState<string>("");
  const [view, setView] = useState<"content" | "diff">("content");
  const [diff, setDiff] = useState<{ breaking: DiffItem[]; compatible: DiffItem[] } | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        // the versions endpoint returns artifact metadata; the version list
        // is the contiguous range 1..currentVersion
        const meta = await api.call<{ currentVersion: number }>("GET", `/artifacts/${encodeURIComponent(name)}/versions`);
        const list = Array.from({ length: meta.currentVersion }, (_, i) => ({ n: i + 1 }));
        setVersions(list);
        if (list.length) setSelected(list[list.length - 1].n);
      } catch (e) { setErr((e as Error).message); }
    })();
  }, [api, name]);

  useEffect(() => {
    if (selected === null) return;
    void (async () => {
      try {
        if (view === "content") {
          const data = await api.call<{ content: unknown }>("GET", `/artifacts/${encodeURIComponent(name)}?version=${selected}`);
          setContent(typeof data.content === "string" ? data.content : JSON.stringify(data.content, null, 2));
        } else if (versions.length >= 2 && selected > 1) {
          const from = selected - 1;
          const d = await api.call<{ breaking: DiffItem[]; compatible: DiffItem[] }>(
            "GET", `/artifacts/${encodeURIComponent(name)}/diff?from=${from}&to=${selected}`);
          setDiff({ breaking: d.breaking ?? [], compatible: d.compatible ?? [] });
        }
      } catch (e) { setErr((e as Error).message); }
    })();
  }, [api, name, selected, view, versions]);

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <h3>{name}</h3>
          <div className="vtabs">
            {versions.map((v) => (
              <button key={v.n} className={v.n === selected ? "" : "ghost"}
                onClick={() => setSelected(v.n)}>v{v.n}</button>
            ))}
          </div>
          <button className={`small ${view === "content" ? "" : "ghost"}`} onClick={() => setView("content")}>内容</button>
          <button className={`small ${view === "diff" ? "" : "ghost"}`} disabled={versions.length < 2}
            onClick={() => setView("diff")}>差异</button>
          <button className="small ghost" onClick={onClose}>关闭</button>
        </header>
        <div className="modal-body">
          {err && <div className="diff-item breaking"><span className="lvl">错误</span>{err}</div>}
          {view === "content" && <pre>{content || "加载中…"}</pre>}
          {view === "diff" && diff && (<>
            {diff.breaking.length === 0 && diff.compatible.length === 0 && <div className="empty">两个版本间无语义差异</div>}
            {diff.breaking.map((d, i) => (
              <div key={`b${i}`} className="diff-item breaking"><span className="lvl">破坏性</span>{d.text}</div>
            ))}
            {diff.compatible.map((d, i) => (
              <div key={`c${i}`} className="diff-item compatible"><span className="lvl">兼容</span>{d.text}</div>
            ))}
          </>)}
        </div>
      </div>
    </div>
  );
}
