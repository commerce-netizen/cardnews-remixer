import { IgError, listMedia, replyToComment, sendMessage, type OutMessage } from "./instagram";
import { accountByIg, accountToken, activeAutomations, firstTime, recordResult, updateAutomation, type AccountRow, type AutomationRow } from "./store";
import type { Automation, AutomationConfig } from "./types";

/**
 * 자동 DM 두뇌 — 인스타가 보내 주는 '새 댓글' 알림을 받아서
 * 키워드가 맞으면 → (공개 답글) + 그 사람에게 DM.
 */

const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/[\s​]+/g, "");

/** '아무 댓글이나'면 전부, 아니면 키워드 중 하나라도 들어 있으면 (예전 저장분: 키워드가 비었으면 전부) */
export function matches(c: Pick<AutomationConfig, "keywords"> & { matchMode?: AutomationConfig["matchMode"] }, text: string): boolean {
  if (c.matchMode === "any" || !c.keywords.length) return true;
  const t = norm(text);
  return c.keywords.some((k) => norm(k) && t.includes(norm(k)));
}

export function dmMessage(c: AutomationConfig): OutMessage {
  if (!c.buttonTitle || !c.buttonUrl) return { text: c.dmText };
  return {
    attachment: {
      type: "template",
      payload: { template_type: "button", text: c.dmText, buttons: [{ type: "web_url", url: c.buttonUrl, title: c.buttonTitle }] },
    },
  };
}

/** 고른 게시물 자동 DM이 먼저, 없으면 '모든 게시물' 자동 DM ('다음 게시물'은 게시물에 붙은 뒤 '고른 게시물'이 된다) */
export function pickAutomation(list: Automation[], mediaId: string, text: string): Automation | null {
  const specific = list.filter((a) => a.config.postScope === "specific" && a.config.mediaIds.includes(mediaId));
  const all = list.filter((a) => a.config.postScope === "all");
  return [...specific, ...all].find((a) => matches(a.config, text)) ?? null;
}

function errText(e: unknown): string {
  if (e instanceof IgError) {
    if (e.code === 190) return "인스타 연결이 끊겼어요. 계정 관리에서 다시 연결해 주세요.";
    if (e.code === 10 || e.code === 200) return "인스타 권한이 없어요. 계정을 다시 연결하고 모든 권한을 허용해 주세요.";
    if (e.code === 4 || e.code === 613 || e.code === 32) return "인스타 발송 한도에 걸렸어요. 잠시 뒤 다시 보내져요.";
    return e.message;
  }
  return (e as Error).message;
}

/** 인스타 시각("2026-12-27T03:00:00+0000")을 숫자로 */
export const igTime = (t?: string | null) => (t ? Date.parse(t.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : NaN);

/**
 * '다음 게시물' 대기 중인 자동 DM을 실제 게시물에 붙인다.
 * 켠 뒤(armedAt) 처음 올라온 게시물 = 가장 이른 새 게시물. 붙으면 '고른 게시물'로 바뀌어 그 게시물에만 계속 보낸다.
 * 댓글이 달린 게시물이 그 '첫 새 게시물'이 아니면(예: 옛날 게시물) 그대로 기다린다.
 */
export async function bindNextPosts(account: AccountRow, list: AutomationRow[], token: string, mediaId: string): Promise<AutomationRow[]> {
  const waiting = list.filter((a) => a.config.postScope === "next" && a.config.armedAt);
  if (!waiting.length) return list;
  if (list.some((a) => a.config.postScope === "specific" && a.config.mediaIds.includes(mediaId))) return list;
  let items;
  try {
    items = (await listMedia(token, account.igUserId)).items;
  } catch (e) {
    console.error("[autodm] 게시물 확인 실패", errText(e));
    return list;
  }
  const out = [...list];
  for (const w of waiting) {
    const since = igTime(w.config.armedAt);
    const fresh = items.filter((m) => igTime(m.timestamp) >= since).sort((a, b) => igTime(a.timestamp) - igTime(b.timestamp));
    const first = fresh[0];
    if (!first) continue;
    const config: AutomationConfig = { ...w.config, postScope: "specific", mediaIds: [first.id], armedAt: null, boundAt: new Date().toISOString() };
    await updateAutomation(w.id, { config });
    out[out.indexOf(w)] = { ...w, config };
  }
  return out;
}

type CommentValue = { id: string; text?: string; from?: { id: string; username?: string }; media?: { id: string } };
export type WebhookBody = { object?: string; entry?: { id: string; changes?: { field: string; value: CommentValue }[] }[] };

export async function handleWebhook(body: WebhookBody): Promise<void> {
  if (!Array.isArray(body.entry)) return;
  for (const entry of body.entry) {
    for (const ch of entry.changes ?? []) {
      if (ch.field === "comments" && ch.value) await onComment(entry.id, ch.value).catch((e) => console.error("[autodm] comment", e));
    }
  }
}

async function onComment(igAccountId: string, v: CommentValue) {
  if (!v.id || !v.media?.id || !v.from?.id) return;
  if (v.from.id === igAccountId) return; // 내가 단 댓글(자동 답글 포함)은 무시
  const account = await accountByIg(igAccountId);
  if (!account) return;
  let list = await activeAutomations(account.id);
  if (!list.length) return;
  const token = await accountToken(account);
  list = await bindNextPosts(account, list, token, v.media.id);
  const a = pickAutomation(list, v.media.id, v.text ?? "");
  if (!a) return;
  if (!(await firstTime(`c:${v.id}`))) return; // 인스타가 같은 알림을 두 번 보낼 때가 있다

  if (a.config.reply) {
    await replyToComment(token, v.id, a.config.reply).catch((e) => console.error("[autodm] 답글 실패", errText(e)));
  }
  try {
    // 댓글에 대한 비공개 답장 — 댓글 하나에 한 번, 7일 안에만 가능
    await sendMessage(token, account.igUserId, { comment_id: v.id }, dmMessage(a.config));
    await recordResult(a.id, null);
  } catch (e) {
    console.error("[autodm] DM 실패", account.username, errText(e));
    await recordResult(a.id, errText(e));
  }
}
