"use client";

import { useEffect, useState } from "react";

type Mode = "off" | "admin" | "all";
const LABEL: Record<Mode, string> = { off: "꺼짐", admin: "관리자·테스터만", all: "모든 회원" };

/** 관리자 화면 · 숏폼 영상 탭 공개 단계 + 테스터 (정규과정 전까지 '관리자·테스터만') */
export default function ShortformModeSection() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [testers, setTesters] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/shortform/settings")
      .then((r) => r.json())
      .then((j) => {
        setMode(j.mode ?? "admin");
        setTesters((j.testers ?? []).join("\n"));
      })
      .catch(() => setMode("admin"));
  }, []);
  const save = async (m: Mode) => {
    setMsg(null);
    const list = testers.split(/[\s,]+/).filter(Boolean);
    const res = await fetch("/api/shortform/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: m, testers: list }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(j.error || "저장하지 못했어요.");
    setMode(j.mode);
    setTesters((j.testers ?? []).join("\n"));
    setMsg(`저장했어요 · ${LABEL[j.mode as Mode]} · 테스터 ${j.testers?.length ?? 0}명`);
  };
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>숏폼 영상 탭 공개</h2>
      <p className="muted small" style={{ margin: 0 }}>정규과정 전에는 '관리자·테스터만'으로 숨겨 두고, 공개할 때 '모든 회원'으로 바꾸세요.</p>
      <div className="row">
        {(["off", "admin", "all"] as Mode[]).map((m) => (
          <button key={m} className={`btn ${mode === m ? "btn-primary" : "btn-secondary"}`} onClick={() => save(m)} disabled={mode === null}>
            {LABEL[m]}
          </button>
        ))}
      </div>
      <label className="field-label" htmlFor="sf-testers">테스터 이메일 (한 줄에 하나) — 숨김 상태에서도 탭이 보이고, 운영자 OpenAI 키로 돌아가요</label>
      <textarea id="sf-testers" rows={3} value={testers} onChange={(e) => setTesters(e.target.value)} placeholder="tester@example.com" />
      <button className="btn btn-secondary" onClick={() => mode && save(mode)} disabled={mode === null}>테스터 저장</button>
      {msg && <div className="notice notice-info" style={{ margin: 0 }}>{msg}</div>}
    </section>
  );
}
