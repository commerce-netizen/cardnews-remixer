"use client";

import { useState } from "react";
import { LIMITS, type Account, type AutomationConfig } from "@/lib/autodm/types";
import MediaPicker from "./MediaPicker";
import PhonePreview from "./PhonePreview";

type Props = {
  accounts: Account[];
  initial: { id?: string; accountId: string; name: string; enabled: boolean; config: AutomationConfig };
  onDone: (saved: { name: string; enabled: boolean } | null) => void;
};

/** 자동 DM 만들기·고치기 — 왼쪽 미리보기 + 오른쪽 설정 3칸 */
export default function AutomationEditor({ accounts, initial, onDone }: Props) {
  const [accountId, setAccountId] = useState(initial.accountId);
  const [name, setName] = useState(initial.name);
  const [c, setC] = useState<AutomationConfig>(initial.config);
  const [keywords, setKeywords] = useState(initial.config.keywords.join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<AutomationConfig>) => setC((old) => ({ ...old, ...p }));
  const account = accounts.find((a) => a.id === accountId);
  const kwList = keywords.split(",").map((s) => s.trim()).filter(Boolean);
  const config = { ...c, keywords: kwList };

  const save = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(initial.id ? `/api/autodm/automations/${initial.id}` : "/api/autodm/automations", {
        method: initial.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, name, enabled, config }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "저장하지 못했어요.");
      onDone(data.automation);
    } catch (e) {
      setError((e as Error).message);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="topbar">
        <button type="button" className="btn btn-secondary btn-back" onClick={() => onDone(null)}>← 목록으로</button>
      </div>
      <h1>{initial.id ? "자동 DM 고치기" : "새 자동 DM 만들기"}</h1>
      <p className="lead">고르고, 키워드 넣고, 보낼 말만 적으면 끝이에요.</p>
      {error && <div className="notice notice-error" role="alert">{error}</div>}

      <div className="split">
        <div className="sticky">
          <PhonePreview c={config} username={account?.username ?? ""} />
        </div>

        <div>
          <section className="card stack">
            <div>
              <label className="field-label" htmlFor="adm-name">이름 (나만 봐요)</label>
              <input id="adm-name" type="text" value={name} maxLength={60} placeholder="예: 제품 정보 보내기" onChange={(e) => setName(e.target.value)} />
            </div>
            {accounts.length > 1 && (
              <div>
                <label className="field-label" htmlFor="adm-acc">보낼 인스타 계정</label>
                <select id="adm-acc" value={accountId} onChange={(e) => { set({ mediaIds: [] }); setAccountId(e.target.value); }}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>@{a.username}</option>)}
                </select>
              </div>
            )}
          </section>

          <section className="card">
            <span className="eyebrow">1</span>
            <h2>어떤 게시물 댓글에 보낼까요?</h2>
            <div className="seg seg-big" role="radiogroup">
              {([["next", "다음 올릴 게시물"], ["specific", "고른 게시물만"], ["all", "모든 게시물"]] as const).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={c.postScope === v} className={c.postScope === v ? "on" : ""} onClick={() => set({ postScope: v })}>
                  {label}
                </button>
              ))}
            </div>
            {c.postScope === "specific" && account && <MediaPicker accountId={account.id} value={c.mediaIds} onChange={(v) => set({ mediaIds: v })} />}
            {c.postScope === "all" && <p className="small muted" style={{ margin: 0 }}>앞으로 올릴 게시물·릴스까지 전부 적용돼요.</p>}
            {c.postScope === "next" && (
              <p className="small muted" style={{ margin: 0 }}>
                게시물 올리기 전에 미리 켜 두세요. 켠 뒤 처음 올리는 게시물·릴스에 자동으로 붙고, 그다음부터는 그 게시물 댓글에만 보내요.
              </p>
            )}
            {c.postScope === "specific" && initial.config.boundAt && (
              <p className="small muted" style={{ margin: "8px 0 0" }}>'다음 올릴 게시물'로 켜 두었던 자동 DM이 새로 올린 게시물에 붙었어요.</p>
            )}
          </section>

          <section className="card stack">
            <div>
              <span className="eyebrow">2</span>
              <h2 style={{ marginBottom: 8 }}>어떤 댓글에 보낼까요?</h2>
              <div className="seg seg-big" role="radiogroup" aria-label="어떤 댓글에 보낼지">
                {([["any", "아무 댓글이나"], ["keywords", "키워드 댓글만"]] as const).map(([v, label]) => (
                  <button key={v} type="button" role="radio" aria-checked={c.matchMode === v} className={c.matchMode === v ? "on" : ""} onClick={() => set({ matchMode: v })}>
                    {label}
                  </button>
                ))}
              </div>
              {c.matchMode === "any" ? (
                <p className="small muted" style={{ margin: "6px 0 0" }}>어떤 댓글이 달려도 전부 DM을 보내요. 이모지 하나만 달아도 보내요.</p>
              ) : (
                <>
                  <label className="field-label" htmlFor="adm-kw" style={{ marginTop: 12 }}>키워드 (여러 개는 쉼표로)</label>
                  <input id="adm-kw" type="text" value={keywords} placeholder="예: 나도, 정보, 링크" onChange={(e) => setKeywords(e.target.value)} />
                  <p className="small muted" style={{ margin: "6px 0 0" }}>댓글에 키워드가 들어 있기만 하면 돼요. 띄어쓰기·영문 대소문자는 상관없어요.</p>
                </>
              )}
            </div>
            <div>
              <label className="field-label" htmlFor="adm-reply">댓글에 다는 공개 답글 (선택 — 비우면 안 달아요)</label>
              <input id="adm-reply" type="text" value={c.reply} maxLength={LIMITS.reply} placeholder="예: DM으로 보내드렸어요!" onChange={(e) => set({ reply: e.target.value })} />
            </div>
          </section>

          <section className="card stack">
            <div>
              <span className="eyebrow">3</span>
              <h2 style={{ marginBottom: 8 }}>보낼 DM</h2>
              <label className="field-label" htmlFor="adm-dm">DM 내용 ({c.dmText.length}/{LIMITS.dmText})</label>
              <textarea id="adm-dm" value={c.dmText} rows={5} maxLength={LIMITS.dmText} placeholder={"예: 댓글 남겨 주셔서 감사해요!\n아래 버튼을 눌러 제품 정보를 확인해 보세요 👇"} onChange={(e) => set({ dmText: e.target.value })} />
            </div>
            <div className="duo-tight adm-btn-fields">
              <div>
                <label className="field-label" htmlFor="adm-bt">링크 버튼 이름 (선택)</label>
                <input id="adm-bt" type="text" value={c.buttonTitle} maxLength={LIMITS.buttonTitle} placeholder="예: 제품 정보 보기" onChange={(e) => set({ buttonTitle: e.target.value })} />
              </div>
              <div>
                <label className="field-label" htmlFor="adm-bu">링크 주소</label>
                <input id="adm-bu" type="url" value={c.buttonUrl} placeholder="https://" onChange={(e) => set({ buttonUrl: e.target.value })} />
              </div>
            </div>
          </section>
        </div>
      </div>

      <div className="approve-bar">
        <div className="inner adm-save-bar">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => save(false)}>꺼 둔 채로 저장</button>
          <button type="button" className="btn btn-primary btn-huge" disabled={busy} onClick={() => save(true)}>
            {busy ? "저장하는 중…" : "저장하고 켜기"}
          </button>
        </div>
      </div>
    </div>
  );
}
