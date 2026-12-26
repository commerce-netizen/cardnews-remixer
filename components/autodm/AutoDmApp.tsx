"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { defaultConfig, type Account, type Automation } from "@/lib/autodm/types";
import AutomationEditor from "./AutomationEditor";

type Item = Automation & { lastError: string | null; lastSentAt: string | null };
type State = { ready: boolean; mock: boolean; admin?: boolean; accounts: Account[]; automations: Item[] };
type View = "list" | "account";

const when = (iso: string) => {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "방금";
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
};

function summary(a: Automation): string {
  const c = a.config;
  const where =
    c.postScope === "all"
      ? "모든 게시물"
      : c.postScope === "next"
        ? a.enabled ? "다음 올릴 게시물 (기다리는 중)" : "다음 올릴 게시물"
        : c.boundAt ? "새로 올린 게시물" : `게시물 ${c.mediaIds.length}개`;
  const any = c.matchMode === "any" || !c.keywords.length;
  const what = any ? "아무 댓글" : `'${c.keywords.slice(0, 3).join("', '")}'${c.keywords.length > 3 ? ` 외 ${c.keywords.length - 3}개` : ""} 댓글`;
  return `${where} · ${what}`;
}

/** 자동 DM 탭 — [자동 DM] 목록·만들기 / [계정 관리] 인스타 연결 */
export default function AutoDmApp() {
  const router = useRouter();
  const params = useSearchParams();
  const [st, setSt] = useState<State | null>(null);
  const [view, setView] = useState<View>("list");
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [toast, setToast] = useState<string | null>(params.get("connected") ? `@${params.get("connected")} 계정을 연결했어요!` : null);
  const [error, setError] = useState<string | null>(params.get("error"));
  const [askDelete, setAskDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/autodm/state");
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) return router.replace("/login?next=/autodm");
    if (!res.ok) {
      setError(data.error || "불러오지 못했어요.");
      setSt({ ready: false, mock: false, accounts: [], automations: [] });
      return;
    }
    setSt(data);
  }, [router]);

  useEffect(() => {
    void load();
    if (params.get("connected") || params.get("error")) router.replace("/autodm");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 만드는 중엔 다른 탭으로 갈 때 한 번 묻게 (사진 생성기와 같은 방식)
  useEffect(() => {
    if (editing) document.body.setAttribute("data-unsaved", "");
    else document.body.removeAttribute("data-unsaved");
    return () => document.body.removeAttribute("data-unsaved");
  }, [editing]);

  if (!st) return <div className="loading"><div className="spinner" /></div>;
  const accounts = st.accounts;

  if (editing && accounts.length) {
    const a = editing === "new" ? null : editing;
    return (
      <AutomationEditor
        accounts={accounts}
        initial={a ? { id: a.id, accountId: a.accountId, name: a.name, enabled: a.enabled, config: { ...defaultConfig(), ...a.config, matchMode: a.config.matchMode ?? (a.config.keywords.length ? "keywords" : "any") } } : { accountId: accounts[0].id, name: "", enabled: true, config: defaultConfig() }}
        onDone={(saved) => {
          setEditing(null);
          setError(null);
          if (saved) {
            const waiting = (saved as { config?: { postScope?: string } }).config?.postScope === "next";
            setToast(
              !saved.enabled
                ? `'${saved.name}'을 꺼 둔 채로 저장했어요.`
                : waiting
                  ? `'${saved.name}' 자동 DM이 켜졌어요. 이제 다음 게시물을 올리면 자동으로 붙어서 DM을 보내요.`
                  : `'${saved.name}' 자동 DM이 켜졌어요. 이제 댓글이 달리면 자동으로 보내요.`,
            );
          }
          void load();
          window.scrollTo({ top: 0 });
        }}
      />
    );
  }

  const toggle = async (a: Item) => {
    setError(null);
    const res = await fetch(`/api/autodm/automations/${a.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !a.enabled }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error || "바꾸지 못했어요.");
    void load();
  };
  const remove = async (id: string) => {
    await fetch(`/api/autodm/automations/${id}`, { method: "DELETE" });
    setAskDelete(null);
    setToast("자동 DM을 지웠어요.");
    void load();
  };
  const disconnect = async (id: string) => {
    await fetch(`/api/autodm/accounts/${id}`, { method: "DELETE" });
    setToast("연결을 끊었어요. 다시 연결하면 만든 자동 DM이 그대로 돌아와요.");
    void load();
  };

  return (
    <div>
      <h1>자동 DM</h1>
      <p className="lead">댓글을 남긴 사람에게 DM을 자동으로 보내 드려요.</p>
      {st.admin && <a className="adm-admin-link" href="/autodm/settings">⚙️ 관리자 설정 (인스타 앱 정보)</a>}

      {toast && <div className="notice notice-info" role="status">{toast}</div>}
      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {st.mock && <div className="notice notice-info">🧪 시험 모드 — 가짜 계정·가짜 게시물이에요. 실제 인스타에는 아무것도 보내지 않아요.</div>}

      {!accounts.length ? (
        <ConnectCard ready={st.ready} />
      ) : (
        <>
          <div className="seg seg-big" role="tablist">
            {([["list", "자동 DM"], ["account", "계정 관리"]] as [View, string][]).map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "on" : ""} onClick={() => setView(v)}>
                {label}
              </button>
            ))}
          </div>

          {view === "list" && (
            <>
              <button type="button" className="btn btn-primary btn-huge" onClick={() => setEditing("new")} style={{ marginBottom: 20 }}>
                + 새 자동 DM 만들기
              </button>

              {!st.automations.length && (
                <div className="card adm-empty">
                  <p><b>아직 만든 자동 DM이 없어요.</b></p>
                  <p className="muted">예) 사진에 &quot;나도&quot; 남겨주시면 DM으로 제품 정보 보내드려요!</p>
                </div>
              )}

              {st.automations.map((a) => (
                <article key={a.id} className={`card adm-item${a.enabled ? "" : " off"}`}>
                  <div className="adm-item-head">
                    <div className="adm-item-title">
                      <b>{a.name}</b>
                      <span className="muted small">
                        {summary(a)}
                        {accounts.length > 1 ? ` · @${accounts.find((x) => x.id === a.accountId)?.username}` : ""}
                      </span>
                    </div>
                    <button type="button" className={`adm-switch${a.enabled ? " on" : ""}`} role="switch" aria-checked={a.enabled} onClick={() => toggle(a)}>
                      <span />
                      {a.enabled ? "켜짐" : "꺼짐"}
                    </button>
                  </div>
                  <p className="adm-item-nums">
                    보낸 DM <b>{a.sentCount.toLocaleString()}</b>개{a.lastSentAt ? ` · 마지막 ${when(a.lastSentAt)}` : ""}
                  </p>
                  {a.lastError && <div className="notice notice-error adm-item-err">최근 발송 실패: {a.lastError}</div>}
                  <div className="row">
                    <button type="button" className="btn btn-secondary" onClick={() => setEditing(a)}>고치기</button>
                    {askDelete === a.id ? (
                      <>
                        <button type="button" className="btn btn-secondary" onClick={() => setAskDelete(null)}>취소</button>
                        <button type="button" className="btn adm-danger" onClick={() => remove(a.id)}>정말 지우기</button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-secondary" onClick={() => setAskDelete(a.id)}>지우기</button>
                    )}
                  </div>
                </article>
              ))}
            </>
          )}

          {view === "account" && (
            <section className="card stack">
              <h2 style={{ margin: 0 }}>연결한 인스타그램 계정</h2>
              {accounts.map((a) => (
                <div key={a.id} className="adm-acct">
                  {a.picture ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.picture} alt="" />
                  ) : (
                    <span className="adm-ava">{a.username.slice(0, 1).toUpperCase()}</span>
                  )}
                  <div>
                    <b>@{a.username}</b>
                    <span className="small muted">{a.status === "active" ? `연결됨 · ${when(a.connectedAt)}` : "연결이 만료됐어요 — 다시 연결해 주세요"}</span>
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => disconnect(a.id)}>연결 끊기</button>
                </div>
              ))}
              <a className="btn btn-secondary" href="/api/autodm/connect">+ 다른 계정 연결 / 다시 연결</a>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function ConnectCard({ ready }: { ready: boolean }) {
  return (
    <section className="card">
      <span className="eyebrow">시작하기</span>
      <h2>내 인스타그램 계정을 연결해 주세요</h2>
      <ol className="adm-steps">
        <li><b>프로페셔널 계정</b>이어야 해요 — 인스타 앱 › 설정 › 계정 유형 및 도구 › <b>프로페셔널 계정으로 전환</b> (무료)</li>
        <li>인스타 앱 › 설정 › 메시지 및 스토리 답장 › 메시지 요청 › 연결된 도구 › <b>&apos;메시지 액세스 허용&apos; 켜기</b></li>
        <li>아래 버튼 → 인스타그램(또는 페이스북)으로 로그인 → 연결할 <b>인스타 계정 선택</b> → 모든 권한 허용</li>
      </ol>
      {ready ? (
        <a className="btn btn-primary btn-huge" href="/api/autodm/connect">인스타그램 연결하기</a>
      ) : (
        <div className="notice notice-error" style={{ margin: 0 }}>운영자가 아직 인스타그램 연결 설정을 마치지 않았어요.</div>
      )}
      <p className="small muted" style={{ margin: "12px 0 0" }}>비밀번호는 돈작가에 저장되지 않아요. 연결은 언제든 끊을 수 있어요.</p>
    </section>
  );
}
