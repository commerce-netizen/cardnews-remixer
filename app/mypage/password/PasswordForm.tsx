"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

/** 비밀번호 바꾸기 — 이메일로 가입한 계정만 (구글·카카오 로그인은 비밀번호가 없음) */
export default function PasswordForm() {
  const sb = supabaseBrowser();
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!sb) return;
    void sb.auth.getUser().then(({ data }) => {
      const user = data.user;
      if (!user) return router.replace("/login?next=/mypage/password");
      setEmail(user.email ?? "");
      const providers = (user.app_metadata?.providers as string[] | undefined) ?? [user.app_metadata?.provider as string];
      setHasPassword(providers.includes("email"));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!sb) {
    return (
      <div className="card">
        <h1>비밀번호 바꾸기</h1>
        <p className="lead" style={{ margin: 0 }}>지금은 로그인 없이 쓰는 상태라 바꿀 비밀번호가 없어요.</p>
      </div>
    );
  }
  if (hasPassword === null) return <div className="loading"><div className="spinner" /></div>;

  const submit = async () => {
    setError(null);
    if (pw.length < 8) return setError("새 비밀번호는 8자 이상으로 해 주세요.");
    if (pw !== pw2) return setError("두 칸에 넣은 비밀번호가 서로 달라요.");
    setBusy(true);
    try {
      const { error: e } = await sb.auth.updateUser({ password: pw });
      if (e) throw e;
      setDone(true);
      setPw("");
      setPw2("");
    } catch (e) {
      const msg = (e as Error).message || "";
      setError(
        /different from the old|same_password/i.test(msg)
          ? "지금 쓰는 비밀번호와 달라야 해요."
          : /reauthenticat|recent/i.test(msg)
            ? "보안을 위해 다시 로그인한 뒤 바꿔 주세요."
            : /weak|characters/i.test(msg)
              ? "비밀번호가 너무 쉬워요. 더 길게, 숫자·영문을 섞어 주세요."
              : "비밀번호를 바꾸지 못했어요. 잠시 뒤 다시 시도해 주세요.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h1>비밀번호 바꾸기</h1>
      <p className="lead">{email} 계정의 비밀번호를 바꿔요.</p>

      {!hasPassword ? (
        <section className="card stack">
          <p style={{ margin: 0 }}>구글·카카오로 로그인한 계정은 비밀번호가 따로 없어요. 비밀번호는 구글·카카오에서 관리해요.</p>
          <Link className="btn btn-secondary" href="/mypage">마이페이지로</Link>
        </section>
      ) : done ? (
        <section className="card stack">
          <div className="notice notice-info" role="status">비밀번호를 바꿨어요. 다음 로그인부터 새 비밀번호를 쓰세요.</div>
          <Link className="btn btn-primary" href="/mypage">마이페이지로</Link>
        </section>
      ) : (
        <section className="card stack">
          {error && <div className="notice notice-error" role="alert">{error}</div>}
          <label htmlFor="pw">새 비밀번호 (8자 이상)</label>
          <input id="pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <label htmlFor="pw2">새 비밀번호 한 번 더</label>
          <input
            id="pw2"
            type="password"
            autoComplete="new-password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !busy && submit()}
          />
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? "바꾸는 중…" : "비밀번호 바꾸기"}
          </button>
          <Link className="link-btn" href="/mypage">← 마이페이지로</Link>
        </section>
      )}
    </div>
  );
}
