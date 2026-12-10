"use client";

import { useEffect, useState } from "react";

type St = { show?: boolean; hasKey?: boolean; serverKey?: boolean; last4?: string | null };

/** 마이페이지 · 내 힉스필드 API 키 — 숏폼 영상 탭이 열린 사람에게만 보인다 */
export default function HfKeySection() {
  const [st, setSt] = useState<St | null>(null);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () =>
    fetch("/api/shortform/key")
      .then((r) => r.json())
      .then(setSt)
      .catch(() => setSt({ show: false }));
  useEffect(() => {
    void load();
  }, []);
  if (!st?.show) return null;

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/shortform/key", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, secret }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "저장하지 못했어요.");
      setId("");
      setSecret("");
      setMsg({ ok: true, text: "연결 확인 완료! 이제 숏폼 영상을 만들 수 있어요." });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    await fetch("/api/shortform/key", { method: "DELETE" });
    setMsg({ ok: true, text: "힉스필드 키를 지웠어요." });
    await load();
  };

  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>설정 · 내 힉스필드 API 키 (숏폼 영상)</h2>
      <p className="muted small" style={{ margin: 0 }}>
        숏폼 영상의 AI 영상 요금은 <b>내 힉스필드 API 계정</b>에서 나가요. 힉스필드 사이트 구독 크레딧과는 별개로, API 계정에 따로 충전해서 써요.
        키는 암호화해서 저장해요.
      </p>
      {msg && <div className={`notice ${msg.ok ? "notice-info" : "notice-error"}`} style={{ margin: 0 }}>{msg.text}</div>}
      {st.serverKey ? (
        <div className="key-status ok"><span>✓ 관리자 — 운영자 키 사용 중</span><b>따로 안 넣어도 돼요</b></div>
      ) : st.hasKey ? (
        <div className="key-status ok"><span>✓ 연결됨</span><b>••••••••{st.last4}</b></div>
      ) : (
        <div className="key-status">아직 키가 없어요.</div>
      )}
      <div className="key-row"><input value={id} onChange={(e) => setId(e.target.value)} placeholder="키 ID (Key ID)" autoComplete="off" spellCheck={false} /></div>
      <div className="key-row"><input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="시크릿 (Secret)" autoComplete="off" spellCheck={false} /></div>
      <button className="btn btn-primary btn-block" onClick={save} disabled={busy || !id.trim() || !secret.trim()}>
        {busy ? "연결 확인 중…" : "연결 확인하고 저장"}
      </button>
      {st.hasKey && !st.serverKey && <button className="link-btn" style={{ alignSelf: "flex-start" }} onClick={remove}>저장된 키 지우기</button>}
      <details>
        <summary className="muted" style={{ cursor: "pointer", padding: "6px 0" }}>힉스필드 API 키는 어디서 받나요?</summary>
        <ol className="guide">
          <li><a href="https://console.higgsfield.ai" target="_blank" rel="noreferrer">console.higgsfield.ai</a> 에 로그인</li>
          <li>결제(Billing)에서 카드 등록 후 10달러 정도 충전</li>
          <li>API Keys → 새 키 만들기 → 나온 <b>키 ID</b>와 <b>시크릿</b>을 위 두 칸에 붙여 넣기 (시크릿은 한 번만 보여요)</li>
        </ol>
        <p className="muted small" style={{ margin: 0 }}>영상 1개(10~15초)에 대략 1~2달러예요. 만들기 전에 화면에 예상 비용이 나와요.</p>
      </details>
    </section>
  );
}
