import { isAdmin } from "@/lib/members";
import { unseal } from "@/lib/secret-box";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { supabaseAdmin } from "@/lib/supabase/server";
import { MOCK } from "./hf";
import { NeedKeyError } from "@/lib/user-key";
import type { User } from "@supabase/supabase-js";

/** 운영자 키 (환경변수 "키ID:시크릿") — 관리자이거나 로그인이 꺼져 있을 때만 쓴다 */
const serverKey = () => process.env.HIGGSFIELD_API_KEY ?? "";

/** 이번 요청에 쓸 힉스필드 API 키 ("키ID:시크릿") */
export async function hfKeyFor(user: User | null): Promise<string> {
  if (MOCK) return "mock:mock";
  if (!AUTH_ENABLED || !user) {
    if (serverKey()) return serverKey();
    throw new NeedKeyError("힉스필드 API 키가 설정되지 않았어요.");
  }
  const { data } = await supabaseAdmin().from("shortform_secrets").select("hf_key_enc").eq("user_id", user.id).maybeSingle();
  if (data?.hf_key_enc) {
    try {
      return unseal(data.hf_key_enc);
    } catch {
      throw new NeedKeyError("저장된 힉스필드 키를 읽지 못했어요. 마이페이지에서 다시 넣어 주세요.");
    }
  }
  if (isAdmin(user) && serverKey()) return serverKey();
  throw new NeedKeyError("마이페이지에서 내 힉스필드 API 키를 먼저 넣어 주세요.");
}

/** "키ID:시크릿" 모양 맞추기 — 두 칸으로 받거나 한 칸에 붙여 넣어도 된다 */
export function normalizeHfKey(id: string, secret?: string): string | null {
  const joined = secret ? `${id.trim()}:${secret.trim()}` : id.trim();
  return /^[A-Za-z0-9_\-.]{6,200}:[A-Za-z0-9_\-.]{6,300}$/.test(joined) ? joined : null;
}
