import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdmin, requireMember } from "@/lib/members";
import { UserFacingError } from "@/lib/errors";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { currentUser } from "@/lib/supabase/server";
import { getSettings } from "./settings";

/** Meta 앱 검수자용 시험 계정: '관리자만' 단계에서도 자동 DM을 써 볼 수 있다 (관리자 설정은 못 봄) */
export const REVIEWER_EMAILS = ["happyyeop020417@naver.com"];
export const isReviewer = (email?: string | null) => !!email && REVIEWER_EMAILS.includes(email.toLowerCase());

/** 로그인한 회원만 (로컬 개발에서 로그인이 꺼져 있으면 'local' 사용자) */
export async function autodmUser(): Promise<{ id: string; email?: string; admin: boolean } | NextResponse> {
  const { mode } = await getSettings();
  if (!AUTH_ENABLED) {
    if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "로그인 설정이 필요해요." }, { status: 500 });
    if (mode === "off") return NextResponse.json({ error: "자동 DM 기능이 꺼져 있어요." }, { status: 404 });
    return { id: "local", admin: true };
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  const admin = isAdmin(user);
  // 꺼짐: 아무도 / 관리자만: 관리자만 / 모두: 회원 전체
  if (mode === "off" || (mode === "admin" && !admin && !isReviewer(user.email))) return NextResponse.json({ error: "자동 DM 기능이 아직 열리지 않았어요." }, { status: 404 });
  try {
    await requireMember(user);
  } catch (e) {
    if (e instanceof UserFacingError) return NextResponse.json({ error: e.message }, { status: 403 });
    throw e;
  }
  return { id: user.id, email: user.email, admin };
}

/* ── 인스타 연결 왕복 때 '누가 시작했는지' 서명 ── */

function signKey(): string {
  return process.env.KEY_ENCRYPTION_SECRET || "dev-only-secret";
}

export function makeState(userId: string): string {
  const body = Buffer.from(JSON.stringify({ u: userId, n: randomBytes(8).toString("hex"), t: Date.now() })).toString("base64url");
  const sig = createHmac("sha256", signKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readState(state: string | null): string | null {
  if (!state) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", signKey()).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const { u, t } = JSON.parse(Buffer.from(body, "base64url").toString()) as { u: string; t: number };
    if (Date.now() - t > 30 * 60 * 1000) return null; // 30분 지나면 무효
    return u;
  } catch {
    return null;
  }
}

/** 웹훅이 진짜 Meta에서 왔는지 (X-Hub-Signature-256 = 앱 시크릿으로 만든 HMAC) */
export function validSignature(raw: string, header: string | null, secret: string): boolean {
  if (!secret) return process.env.AUTODM_MOCK === "1";
  if (!header?.startsWith("sha256=")) return false;
  const want = createHmac("sha256", secret).update(raw).digest();
  const got = Buffer.from(header.slice(7), "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
