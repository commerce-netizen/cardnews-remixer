import { IgError, replyToComment, sendMessage, type OutMessage } from "./instagram";
import { accountByIg, accountToken, activeAutomations, firstTime, recordResult } from "./store";
import type { Automation, AutomationConfig } from "./types";

/**
 * 자동 DM 두뇌 — 인스타가 보내 주는 '새 댓글' 알림을 받아서
 * 키워드가 맞으면 → (공개 답글) + 그 사람에게 DM.
 */

const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/[\s​]+/g, "");

/** 키워드가 비었으면 아무 댓글이나, 아니면 키워드 중 하나라도 들어 있으면 */
export function matches(c: Pick<AutomationConfig, "keywords">, text: string): boolean {
  if (!c.keywords.length) return true;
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

/** 고른 게시물 자동 DM이 먼저, 없으면 '모든 게시물' 자동 DM */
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

type CommentValue = { id: string; text?: string; from?: { id: string; username?: string }; media?: { id: string } };
export type WebhookBody = { object?: string; entry?: { id: string; changes?: { field: string; value: CommentValue }[] }[] };

export async function handleWebhook(body: WebhookBody): Promise<void> {
  if (body.object !== "instagram" || !Array.isArray(body.entry)) return;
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
  const a = pickAutomation(await activeAutomations(account.id), v.media.id, v.text ?? "");
  if (!a) return;
  if (!(await firstTime(`c:${v.id}`))) return; // 인스타가 같은 알림을 두 번 보낼 때가 있다

  const token = await accountToken(account);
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
