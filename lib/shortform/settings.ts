import type { User } from "@supabase/supabase-js";
import { isAdmin, requireMember } from "@/lib/members";
import { UserFacingError } from "@/lib/errors";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { currentUser, supabaseAdmin } from "@/lib/supabase/server";

/**
 * 숏폼 영상 탭 공개 단계 — 관리자 화면에서 바꾼다.
 *  off: 아무에게도 안 보임 / admin: 관리자만 (기본, 정규과정 전까지 숨김) / all: 모든 회원
 * 표가 아직 없으면 admin 으로 본다.
 */
export type Mode = "off" | "admin" | "all";

let cache: { at: number; mode: Mode } | null = null;

export async function getMode(fresh = false): Promise<Mode> {
  if (!AUTH_ENABLED) return "all";
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.mode;
  let mode: Mode = "admin";
  try {
    const { data } = await supabaseAdmin().from("shortform_settings").select("mode").eq("id", 1).maybeSingle();
    if (data?.mode === "off" || data?.mode === "all" || data?.mode === "admin") mode = data.mode;
  } catch (e) {
    console.error("[shortform] 설정 읽기 실패", (e as Error).message);
  }
  cache = { at: Date.now(), mode };
  return mode;
}

export async function setMode(mode: Mode): Promise<void> {
  const { error } = await supabaseAdmin().from("shortform_settings").upsert({ id: 1, mode, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  cache = null;
}

export function canSee(mode: Mode, user: User | null): boolean {
  if (!AUTH_ENABLED) return true;
  if (mode === "all") return !!user;
  if (mode === "admin") return isAdmin(user);
  return false;
}

export class HiddenError extends UserFacingError {}

/** 숏폼 API 를 쓸 수 있는 사람인지 — 로그인 + 회원 + 공개 단계 */
export async function requireShortform(): Promise<User | null> {
  if (!AUTH_ENABLED) return null;
  const user = await currentUser();
  if (!user) throw new UserFacingError("로그인이 필요해요. 오른쪽 위 '로그인'을 눌러 주세요.");
  await requireMember(user);
  if (!canSee(await getMode(), user)) throw new HiddenError("아직 열리지 않은 기능이에요.");
  return user;
}
