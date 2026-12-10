"use client";

import { useEffect, useState } from "react";

type Mode = "off" | "admin" | "all";
const LABEL: Record<Mode, string> = { off: "꺼짐", admin: "관리자만", all: "모든 회원" };

/** 관리자 화면 · 숏폼 영상 탭 공개 단계 (정규과정 전까지 '관리자만') */
export default function ShortformModeSection() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/shortform/settings")
      .then((r) => r.json())
      .then((j) => setMode(j.mode ?? "admin"))
      .catch(() => setMode("admin"));
  }, []);
  const save = async (m: Mode) => {
    setMsg(null);
    const res = await fetch("/api/shortform/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: m }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(j.error || "저장하지 못했어요.");
    setMode(m);
    setMsg(`숏폼 영상 탭: ${LABEL[m]}`);
  };
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>숏폼 영상 탭 공개</h2>
      <p className="muted small" style={{ margin: 0 }}>정규과정 전에는 '관리자만'으로 숨겨 두고, 공개할 때 '모든 회원'으로 바꾸세요.</p>
      <div className="row">
        {(["off", "admin", "all"] as Mode[]).map((m) => (
          <button key={m} className={`btn ${mode === m ? "btn-primary" : "btn-secondary"}`} onClick={() => save(m)} disabled={mode === null}>
            {LABEL[m]}
          </button>
        ))}
      </div>
      {msg && <div className="notice notice-info" style={{ margin: 0 }}>{msg}</div>}
    </section>
  );
}
