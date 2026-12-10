import type { User } from "@supabase/supabase-js";
import { isAdmin, requireMember } from "@/lib/members";
import { UserFacingError } from "@/lib/errors";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { currentUser, supabaseAdmin } from "@/lib/supabase/server";

/**
 * 숏폼 영상 탭 공개 단계 — 관리자 화면에서 바꾼다.
 *  off: 아무에게도 안 보임 / admin: 관리자 + 테스터만 (기본, 정규과정 전까지 숨김) / all: 모든 회원
 * 테스터 = 관리자 화면에 적어 둔 이메일 (숨김 상태에서 미리 써 보는 계정, 운영자 OpenAI 키로 돌아감)
 * 표가 아직 없으면 admin + 테스터 없음으로 본다.
 */
export type Mode = "off" | "admin" | "all";
export type Settings = { mode: Mode; testers: string[] };

let cache: { at: number; s: Settings } | null = null;

const cleanEmails = (list: unknown): string[] =>
  Array.isArray(list)
    ? [...new Set(list.map((e) => String(e).trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))].slice(0, 50)
    : [];

export async function getSettings(fresh = false): Promise<Settings> {
  if (!AUTH_ENABLED) return { mode: "all", testers: [] };
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.s;
  const s: Settings = { mode: "admin", testers: [] };
  try {
    const { data } = await supabaseAdmin().from("shortform_settings").select("mode, testers").eq("id", 1).maybeSingle();
    if (data?.mode === "off" || data?.mode === "all" || data?.mode === "admin") s.mode = data.mode;
    s.testers = cleanEmails(data?.testers);
  } catch (e) {
    console.error("[shortform] 설정 읽기 실패", (e as Error).message);
  }
  cache = { at: Date.now(), s };
  return s;
}

export async function saveSettings(next: { mode: Mode; testers: unknown }): Promise<Settings> {
  const s: Settings = { mode: next.mode, testers: cleanEmails(next.testers) };
  const { error } = await supabaseAdmin()
    .from("shortform_settings")
    .upsert({ id: 1, mode: s.mode, testers: s.testers, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  cache = null;
  return s;
}

export function isTester(s: Settings, user: User | null): boolean {
  return !!user?.email && s.testers.includes(user.email.toLowerCase());
}

export function canSee(s: Settings, user: User | null): boolean {
  if (!AUTH_ENABLED) return true;
  if (!user) return false;
  if (isAdmin(user) || isTester(s, user)) return s.mode !== "off" || isAdmin(user);
  return s.mode === "all";
}

export class HiddenError extends UserFacingError {}

/** 숏폼 API 를 쓸 수 있는 사람인지 — 로그인 + 회원 + 공개 단계 */
export async function requireShortform(): Promise<{ user: User | null; tester: boolean }> {
  if (!AUTH_ENABLED) return { user: null, tester: false };
  const user = await currentUser();
  if (!user) throw new UserFacingError("로그인이 필요해요. 오른쪽 위 '로그인'을 눌러 주세요.");
  await requireMember(user);
  const s = await getSettings();
  const tester = isTester(s, user);
  if (!canSee(s, user)) throw new HiddenError("아직 열리지 않은 기능이에요.");
  return { user, tester };
}
