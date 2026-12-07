import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { seal, unseal } from "@/lib/secret-box";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { supabaseAdmin } from "@/lib/supabase/server";
import { refreshToken } from "./instagram";
import type { Account, Automation, AutomationConfig } from "./types";

/**
 * 자동 DM 저장소. 실제 운영 = Supabase(autodm_* 표, supabase/autodm.sql).
 * 로그인(Supabase)이 없는 로컬 개발에서만 임시 파일에 저장해 화면을 확인할 수 있게 한다.
 */

export type AccountRow = Account & { userId: string; tokenEnc: string };
export type AutomationRow = Automation & { userId: string; lastError: string | null; lastSentAt: string | null };

const DEV = !AUTH_ENABLED && process.env.NODE_ENV !== "production";
const DEV_FILE = join(tmpdir(), "donjakga-autodm-dev.json");
type DevDb = { accounts: AccountRow[]; automations: AutomationRow[]; seen: string[] };

function devLoad(): DevDb {
  try {
    return JSON.parse(readFileSync(DEV_FILE, "utf8")) as DevDb;
  } catch {
    return { accounts: [], automations: [], seen: [] };
  }
}
function devEdit<T>(fn: (db: DevDb) => T): T {
  const db = devLoad();
  const r = fn(db);
  writeFileSync(DEV_FILE, JSON.stringify(db));
  return r;
}

const enc = (t: string) => (DEV && !process.env.KEY_ENCRYPTION_SECRET ? `plain.${t}` : seal(t));
const dec = (t: string) => (t.startsWith("plain.") ? t.slice(6) : unseal(t));

function must<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(`[autodm db] ${r.error.message}`);
  return r.data;
}

/* ── 행 ↔ 객체 ── */

type DbAccount = { id: string; user_id: string; ig_user_id: string; username: string; name: string | null; picture: string | null; token_enc: string; token_expires_at: string | null; status: Account["status"]; connected_at: string };
const toAccount = (r: DbAccount): AccountRow => ({
  id: r.id,
  userId: r.user_id,
  igUserId: r.ig_user_id,
  username: r.username,
  name: r.name,
  picture: r.picture,
  tokenEnc: r.token_enc,
  tokenExpiresAt: r.token_expires_at,
  status: r.status,
  connectedAt: r.connected_at,
});
type DbAutomation = { id: string; user_id: string; account_id: string; name: string; enabled: boolean; config: AutomationConfig; sent_count: number; last_error: string | null; last_sent_at: string | null; created_at: string; updated_at: string };
const toAutomation = (r: DbAutomation): AutomationRow => ({
  id: r.id,
  userId: r.user_id,
  accountId: r.account_id,
  name: r.name,
  enabled: r.enabled,
  config: r.config,
  sentCount: r.sent_count,
  lastError: r.last_error,
  lastSentAt: r.last_sent_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const publicAccount = ({ tokenEnc: _t, userId: _u, ...a }: AccountRow): Account => a;
export const publicAutomation = ({ userId: _u, ...a }: AutomationRow) => a;

/* ── 계정 ── */

export async function listAccounts(userId: string): Promise<AccountRow[]> {
  if (DEV) return devLoad().accounts.filter((a) => a.userId === userId && a.status !== "disconnected");
  const rows = must(await supabaseAdmin().from("autodm_accounts").select("*").eq("user_id", userId).neq("status", "disconnected").order("connected_at"));
  return (rows as DbAccount[]).map(toAccount);
}

export async function accountById(id: string): Promise<AccountRow | null> {
  if (DEV) return devLoad().accounts.find((a) => a.id === id) ?? null;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = must(await supabaseAdmin().from("autodm_accounts").select("*").eq("id", id).maybeSingle());
  return r ? toAccount(r as DbAccount) : null;
}

export async function accountByIg(igUserId: string): Promise<AccountRow | null> {
  if (DEV) return devLoad().accounts.find((a) => a.igUserId === igUserId && a.status === "active") ?? null;
  const r = must(await supabaseAdmin().from("autodm_accounts").select("*").eq("ig_user_id", igUserId).eq("status", "active").maybeSingle());
  return r ? toAccount(r as DbAccount) : null;
}

/** 연결(다시 연결 포함). 다른 회원이 이미 연결해 쓰는 인스타 계정이면 막는다 */
export async function saveAccount(userId: string, p: { igUserId: string; username: string; name?: string; picture?: string }, token: string, expiresAt: string): Promise<void> {
  const now = new Date().toISOString();
  if (DEV) {
    return devEdit((db) => {
      const old = db.accounts.find((a) => a.igUserId === p.igUserId);
      if (old && old.userId !== userId && old.status !== "disconnected") throw new Error("TAKEN");
      db.accounts = db.accounts.filter((a) => a.igUserId !== p.igUserId);
      db.accounts.push({ id: old?.id ?? randomUUID(), userId, igUserId: p.igUserId, username: p.username, name: p.name ?? null, picture: p.picture ?? null, tokenEnc: enc(token), tokenExpiresAt: expiresAt, status: "active", connectedAt: now });
    });
  }
  const sb = supabaseAdmin();
  const old = must(await sb.from("autodm_accounts").select("user_id,status").eq("ig_user_id", p.igUserId).maybeSingle()) as { user_id: string; status: string } | null;
  if (old && old.user_id !== userId && old.status !== "disconnected") throw new Error("TAKEN");
  must(
    await sb.from("autodm_accounts").upsert(
      { user_id: userId, ig_user_id: p.igUserId, username: p.username, name: p.name ?? null, picture: p.picture ?? null, token_enc: enc(token), token_expires_at: expiresAt, status: "active", connected_at: now, updated_at: now },
      { onConflict: "ig_user_id" },
    ),
  );
}

export async function setAccountStatus(id: string, status: Account["status"]): Promise<void> {
  if (DEV) return devEdit((db) => db.accounts.forEach((a) => a.id === id && (a.status = status)));
  must(await supabaseAdmin().from("autodm_accounts").update({ status, updated_at: new Date().toISOString() }).eq("id", id));
}

/** 쓸 수 있는 토큰 (60일짜리 — 만료 10일 안쪽이면 먼저 연장) */
export async function accountToken(a: AccountRow): Promise<string> {
  const token = dec(a.tokenEnc);
  const left = a.tokenExpiresAt ? new Date(a.tokenExpiresAt).getTime() - Date.now() : Infinity;
  if (left <= 0) {
    await setAccountStatus(a.id, "expired");
    return token;
  }
  if (left < 10 * 864e5) {
    try {
      const r = await refreshToken(token);
      if (DEV) devEdit((db) => db.accounts.forEach((x) => x.id === a.id && Object.assign(x, { tokenEnc: enc(r.token), tokenExpiresAt: r.expiresAt })));
      else must(await supabaseAdmin().from("autodm_accounts").update({ token_enc: enc(r.token), token_expires_at: r.expiresAt }).eq("id", a.id));
      return r.token;
    } catch (e) {
      console.error("[autodm] 토큰 연장 실패", a.username, (e as Error).message);
    }
  }
  return token;
}

/* ── 자동 DM ── */

export async function listAutomations(userId: string): Promise<AutomationRow[]> {
  if (DEV) return devLoad().automations.filter((a) => a.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows = must(await supabaseAdmin().from("autodm_automations").select("*").eq("user_id", userId).order("created_at", { ascending: false }));
  return (rows as DbAutomation[]).map(toAutomation);
}

export async function automationById(id: string): Promise<AutomationRow | null> {
  if (DEV) return devLoad().automations.find((a) => a.id === id) ?? null;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = must(await supabaseAdmin().from("autodm_automations").select("*").eq("id", id).maybeSingle());
  return r ? toAutomation(r as DbAutomation) : null;
}

export async function activeAutomations(accountId: string): Promise<AutomationRow[]> {
  if (DEV) return devLoad().automations.filter((a) => a.accountId === accountId && a.enabled);
  const rows = must(await supabaseAdmin().from("autodm_automations").select("*").eq("account_id", accountId).eq("enabled", true).order("created_at", { ascending: false }));
  return (rows as DbAutomation[]).map(toAutomation);
}

export async function createAutomation(userId: string, accountId: string, name: string, enabled: boolean, config: AutomationConfig): Promise<AutomationRow> {
  const now = new Date().toISOString();
  if (DEV) {
    const row: AutomationRow = { id: randomUUID(), userId, accountId, name, enabled, config, sentCount: 0, lastError: null, lastSentAt: null, createdAt: now, updatedAt: now };
    devEdit((db) => db.automations.push(row));
    return row;
  }
  const row = must(await supabaseAdmin().from("autodm_automations").insert({ user_id: userId, account_id: accountId, name, enabled, config }).select("*").single());
  return toAutomation(row as DbAutomation);
}

export async function updateAutomation(id: string, patch: { name?: string; enabled?: boolean; config?: AutomationConfig; accountId?: string }): Promise<void> {
  const now = new Date().toISOString();
  if (DEV) return devEdit((db) => db.automations.forEach((a) => a.id === id && Object.assign(a, patch, { updatedAt: now })));
  const { accountId, ...rest } = patch;
  must(await supabaseAdmin().from("autodm_automations").update({ ...rest, ...(accountId ? { account_id: accountId } : {}), updated_at: now }).eq("id", id));
}

export async function deleteAutomation(id: string): Promise<void> {
  if (DEV) return devEdit((db) => void (db.automations = db.automations.filter((a) => a.id !== id)));
  must(await supabaseAdmin().from("autodm_automations").delete().eq("id", id));
}

/** 발송 결과 — 성공이면 보낸 수 +1, 실패면 마지막 실패 이유를 남겨 화면에 보여 준다 */
export async function recordResult(automationId: string, error: string | null): Promise<void> {
  const now = new Date().toISOString();
  if (DEV) {
    return devEdit((db) => {
      const a = db.automations.find((x) => x.id === automationId);
      if (!a) return;
      if (error) a.lastError = error;
      else Object.assign(a, { sentCount: a.sentCount + 1, lastSentAt: now, lastError: null });
    });
  }
  const { error: e } = await supabaseAdmin().rpc("autodm_result", { p_automation: automationId, p_error: error });
  if (e) console.error("[autodm] result", e.message);
}

/** 처음 보는 댓글이면 true */
export async function firstTime(key: string): Promise<boolean> {
  if (DEV) {
    return devEdit((db) => {
      if (db.seen.includes(key)) return false;
      db.seen = [...db.seen, key].slice(-5000);
      return true;
    });
  }
  const { error } = await supabaseAdmin().from("autodm_seen").insert({ key });
  if (!error) return true;
  if (error.code === "23505") return false;
  console.error("[autodm] seen", error.message);
  return true;
}
