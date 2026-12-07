import { createHmac } from "node:crypto";
import { seal, unseal } from "@/lib/secret-box";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { supabaseAdmin } from "@/lib/supabase/server";
import { MOCK } from "./config";

/**
 * 자동 DM 운영 설정 — Vercel 환경변수 없이 관리자 화면(/autodm/settings)에서 바꾼다.
 *  mode: off = 전부 끔(탭·웹훅 모두) / admin = 관리자만 보고 시험 / all = 모든 회원
 *  appId·appSecret: Meta 앱 ID·앱 시크릿(앱 설정 › 기본 설정), configId: 통합 로그인 구성 ID (시크릿은 암호화 보관)
 * 환경변수(INSTAGRAM_APP_ID 등)가 있으면 그게 먼저다.
 */
export type Mode = "off" | "admin" | "all";
export type AutodmSettings = { mode: Mode; appId: string; appSecret: string; configId: string; secretLast4: string; verifyToken: string };

let cache: { at: number; v: AutodmSettings } | null = null;

export function verifyToken(): string {
  if (process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN) return process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN;
  const s = process.env.KEY_ENCRYPTION_SECRET || "dev-only-secret";
  return "dj_" + createHmac("sha256", s).update("autodm-webhook-verify").digest("hex").slice(0, 24);
}

export async function getSettings(fresh = false): Promise<AutodmSettings> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.v;
  let mode: Mode = MOCK || process.env.NEXT_PUBLIC_ENABLE_AUTODM === "1" ? "all" : "off";
  let appId = process.env.INSTAGRAM_APP_ID ?? "";
  let appSecret = process.env.INSTAGRAM_APP_SECRET ?? "";
  let configId = process.env.INSTAGRAM_CONFIG_ID ?? "";
  if (AUTH_ENABLED && !MOCK) {
    try {
      const { data } = await supabaseAdmin().from("autodm_settings").select("mode, app_id, app_secret_enc, config_id").eq("id", 1).maybeSingle();
      if (data) {
        if (process.env.NEXT_PUBLIC_ENABLE_AUTODM !== "1") mode = (data.mode as Mode) ?? "off";
        if (!appId) appId = data.app_id ?? "";
        if (!appSecret && data.app_secret_enc) appSecret = unseal(data.app_secret_enc);
        if (!configId) configId = data.config_id ?? "";
      }
    } catch (e) {
      console.error("[autodm] 설정 읽기 실패", (e as Error).message); // 표가 아직 없으면 꺼진 걸로
    }
  }
  const v = { mode, appId, appSecret, configId, secretLast4: appSecret.slice(-4), verifyToken: verifyToken() };
  cache = { at: Date.now(), v };
  return v;
}

export async function saveSettings(p: { mode?: Mode; appId?: string; appSecret?: string; configId?: string }): Promise<void> {
  const row: Record<string, unknown> = { id: 1, updated_at: new Date().toISOString() };
  if (p.mode) row.mode = p.mode;
  if (p.appId !== undefined) row.app_id = p.appId.trim();
  if (p.configId !== undefined) row.config_id = p.configId.trim();
  if (p.appSecret) row.app_secret_enc = seal(p.appSecret.trim());
  const { error } = await supabaseAdmin().from("autodm_settings").upsert(row);
  if (error) throw new Error(error.message);
  cache = null;
}

export const credsOf = (s: AutodmSettings) => (s.appId && s.appSecret && s.configId ? { id: s.appId, secret: s.appSecret, configId: s.configId } : null);
