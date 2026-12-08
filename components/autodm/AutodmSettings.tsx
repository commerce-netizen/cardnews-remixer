"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type S = { mode: "off" | "admin" | "all"; appId: string; configId: string; hasSecret: boolean; secretLast4: string; verifyToken: string; redirectUrl: string; webhookUrl: string };

function Copy({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <span className="field-label">{label}</span>
      <div className="adm-line">
        <input type="text" readOnly value={value} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { void navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}>
          {done ? "복사됨" : "복사"}
        </button>
      </div>
    </div>
  );
}

/** 관리자: 자동 DM 켜기/끄기 + Meta(인스타) 앱 연결 정보 */
export default function AutodmSettings() {
  const [s, setS] = useState<S | null>(null);
  const [appId, setAppId] = useState("");
  const [secret, setSecret] = useState("");
  const [configId, setConfigId] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const res = await fetch("/api/autodm/settings");
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setError(d.error || "불러오지 못했어요.");
    setS(d);
    setAppId(d.appId ?? "");
    setConfigId(d.configId ?? "");
  };
  useEffect(() => {
    void load();
  }, []);

  const save = async (patch: Partial<{ mode: S["mode"]; appId: string; appSecret: string; configId: string }>, ok: string) => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/autodm/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "저장하지 못했어요.");
      setSecret("");
      setMsg(ok);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !s) return <div className="notice notice-error">{error}</div>;
  if (!s) return <div className="loading"><div className="spinner" /></div>;

  return (
    <div>
      <div className="topbar"><Link className="btn btn-secondary btn-back" href="/autodm">← 자동 DM</Link></div>
      <h1>자동 DM 관리자 설정</h1>
      <p className="lead">켜고 끄기와 인스타그램 연결 정보를 관리해요. 관리자만 볼 수 있어요.</p>
      {msg && <div className="notice notice-info" role="status">{msg}</div>}
      {error && <div className="notice notice-error" role="alert">{error}</div>}

      <section className="card">
        <h2>누가 쓸 수 있나요?</h2>
        <div className="seg seg-big" role="radiogroup">
          {([["off", "끄기"], ["admin", "관리자만 (시험)"], ["all", "모든 회원"]] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={s.mode === v} className={s.mode === v ? "on" : ""} disabled={busy} onClick={() => save({ mode: v }, v === "off" ? "자동 DM을 껐어요. 탭이 사라지고 발송도 멈춰요." : v === "admin" ? "관리자만 쓸 수 있게 바꿨어요." : "모든 회원이 쓸 수 있게 열었어요.")}>
              {label}
            </button>
          ))}
        </div>
        <p className="small muted" style={{ margin: 0 }}>문제가 생기면 &apos;끄기&apos; — 탭이 사라지고 자동 발송도 바로 멈춰요. 사진 생성기에는 영향 없어요.</p>
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0 }}>Meta(인스타그램) 앱 연결 정보</h2>
        <div>
          <label className="field-label" htmlFor="adm-appid">Meta 앱 ID (앱 설정 › 기본 설정)</label>
          <input id="adm-appid" type="text" inputMode="numeric" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="숫자" />
        </div>
        <div>
          <label className="field-label" htmlFor="adm-secret">Meta 앱 시크릿 {s.hasSecret && <span className="muted">(저장됨 ····{s.secretLast4} — 바꿀 때만 입력)</span>}</label>
          <input id="adm-secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={s.hasSecret ? "바꿀 때만 넣으세요" : "시크릿 붙여 넣기"} />
        </div>
        <div>
          <label className="field-label" htmlFor="adm-config">통합 로그인 구성 ID (Configuration ID)</label>
          <input id="adm-config" type="text" inputMode="numeric" value={configId} onChange={(e) => setConfigId(e.target.value)} placeholder="숫자" />
        </div>
        <button type="button" className="btn btn-primary" disabled={busy || (!secret && appId === s.appId && configId === s.configId)} onClick={() => save({ appId, configId, ...(secret ? { appSecret: secret } : {}) }, "저장했어요. 이제 회원이 인스타그램을 연결할 수 있어요.")}>
          저장하기
        </button>
        <p className="small muted" style={{ margin: 0 }}>시크릿은 암호화해서 보관하고 화면에는 끝 4자리만 보여요.</p>
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0 }}>Meta 앱에 적을 값</h2>
        <Copy label="리디렉션 URL (유효한 OAuth 리디렉션 URI)" value={s.redirectUrl} />
        <Copy label="웹훅 콜백 URL" value={s.webhookUrl} />
        <Copy label="웹훅 확인 토큰" value={s.verifyToken} />
      </section>
    </div>
  );
}
