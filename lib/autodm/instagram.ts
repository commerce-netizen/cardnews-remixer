import { GRAPH, MOCK } from "./config";

type Creds = { id: string; secret: string } | null;
import type { Media } from "./types";

/**
 * 인스타그램 API (Instagram API with Instagram Login — 페이스북 페이지 없이 인스타 프로페셔널 계정만으로 연결).
 * 필요한 권한: instagram_business_basic, instagram_business_manage_comments, instagram_business_manage_messages
 * AUTODM_MOCK=1 이면 실제로 보내지 않고 서버 로그에만 찍는다.
 */
export const SCOPES = ["instagram_business_basic", "instagram_business_manage_comments", "instagram_business_manage_messages"];

export class IgError extends Error {
  constructor(message: string, public code?: number, public subcode?: number) {
    super(message);
  }
}

async function ig<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, cache: "no-store" });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_subcode?: number } };
  if (!res.ok || data.error) {
    const e = data.error ?? {};
    throw new IgError(e.message || `인스타그램 응답 오류 (${res.status})`, e.code, e.error_subcode);
  }
  return data as T;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/* ── 연결(로그인) ── */

export function authorizeUrl(creds: Creds, redirectUri: string, state: string): string {
  if (MOCK && !creds) return `${redirectUri}?code=mock&state=${encodeURIComponent(state)}`;
  if (!creds) throw new Error("운영자가 아직 인스타그램 연결 설정을 마치지 않았어요.");
  const u = new URL("https://www.instagram.com/oauth/authorize");
  u.searchParams.set("client_id", creds.id);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", SCOPES.join(","));
  u.searchParams.set("state", state);
  u.searchParams.set("force_reauth", "true");
  return u.toString();
}

/** 받은 code → 60일짜리 토큰 */
export async function exchangeCode(creds: Creds, code: string, redirectUri: string): Promise<{ token: string; expiresAt: string; igUserId: string }> {
  if (MOCK && code === "mock") return { token: "mock-token", expiresAt: new Date(Date.now() + 60 * 864e5).toISOString(), igUserId: "17841400000000001" };
  if (!creds) throw new Error("운영자가 아직 인스타그램 연결 설정을 마치지 않았어요.");
  const body = new URLSearchParams({
    client_id: creds.id,
    client_secret: creds.secret,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code: code.replace(/#_$/, ""),
  });
  const short = await ig<{ access_token: string; user_id: string | number }>("https://api.instagram.com/oauth/access_token", { method: "POST", body });
  const long = await ig<{ access_token: string; expires_in: number }>(
    `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(creds.secret)}&access_token=${encodeURIComponent(short.access_token)}`,
  );
  return { token: long.access_token, expiresAt: new Date(Date.now() + long.expires_in * 1000).toISOString(), igUserId: String(short.user_id) };
}

/** 만료 전에 60일 연장 (발급 24시간 뒤부터 가능) */
export async function refreshToken(token: string): Promise<{ token: string; expiresAt: string }> {
  if (MOCK && token.startsWith("mock")) return { token, expiresAt: new Date(Date.now() + 60 * 864e5).toISOString() };
  const r = await ig<{ access_token: string; expires_in: number }>(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
  );
  return { token: r.access_token, expiresAt: new Date(Date.now() + r.expires_in * 1000).toISOString() };
}

export type Profile = { igUserId: string; username: string; name?: string; picture?: string; accountType?: string };

export async function getProfile(token: string): Promise<Profile> {
  if (MOCK && token.startsWith("mock")) return { igUserId: "17841400000000001", username: "donjakga_test", name: "돈작가 테스트", accountType: "BUSINESS" };
  const p = await ig<{ user_id?: string; id: string; username: string; name?: string; profile_picture_url?: string; account_type?: string }>(
    `${GRAPH}/me?fields=user_id,username,name,profile_picture_url,account_type`,
    { headers: bearer(token) },
  );
  return { igUserId: String(p.user_id ?? p.id), username: p.username, name: p.name, picture: p.profile_picture_url, accountType: p.account_type };
}

/** 이 계정의 댓글·DM 알림을 우리 웹훅으로 받게 등록 */
export async function subscribeWebhooks(token: string): Promise<void> {
  if (MOCK && token.startsWith("mock")) return;
  await ig(`${GRAPH}/me/subscribed_apps?subscribed_fields=comments`, { method: "POST", headers: bearer(token) });
}

/* ── 게시물 ── */

const MOCK_MEDIA: Media[] = Array.from({ length: 9 }, (_, i) => ({
  id: `mock-media-${i + 1}`,
  caption: ["댓글에 '링크' 남기면 DM으로 보내드려요", "이번 주 꿀템 모음 🛒", "부업 시작하는 법 3단계", "무료 강의 신청은 댓글로!", "오늘의 레시피", "육아템 추천 TOP5", "다이어트 식단 공유", "살림 꿀팁", "신상 할인 정보"][i],
  mediaType: "IMAGE",
  thumb: `https://picsum.photos/seed/donjakga${i + 1}/400/500`,
  permalink: "https://www.instagram.com/",
  timestamp: new Date(Date.now() - i * 864e5).toISOString(),
}));

export async function listMedia(token: string, after?: string): Promise<{ items: Media[]; next?: string }> {
  if (MOCK && token.startsWith("mock")) return { items: MOCK_MEDIA };
  const u = new URL(`${GRAPH}/me/media`);
  u.searchParams.set("fields", "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp");
  u.searchParams.set("limit", "24");
  if (after) u.searchParams.set("after", after);
  const r = await ig<{
    data: { id: string; caption?: string; media_type?: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp?: string }[];
    paging?: { cursors?: { after?: string }; next?: string };
  }>(u.toString(), { headers: bearer(token) });
  return {
    items: r.data.map((m) => ({
      id: m.id,
      caption: m.caption,
      mediaType: m.media_type,
      thumb: m.media_type === "VIDEO" ? m.thumbnail_url : m.media_url,
      permalink: m.permalink,
      timestamp: m.timestamp,
    })),
    next: r.paging?.next ? r.paging.cursors?.after : undefined,
  };
}


/* ── 보내기 ── */

export type Recipient = { comment_id: string };

/** 인스타 메시지 모양: 글만 / 글+링크 버튼 */
export type OutMessage =
  | { text: string }
  | {
      attachment: {
        type: "template";
        payload: { template_type: "button"; text: string; buttons: { type: "web_url"; url: string; title: string }[] };
      };
    };

export async function sendMessage(token: string, igUserId: string, recipient: Recipient, message: OutMessage): Promise<void> {
  if (MOCK && token.startsWith("mock")) {
    console.log("[autodm:mock] DM →", JSON.stringify(recipient), JSON.stringify(message));
    return;
  }
  await ig(`${GRAPH}/${igUserId}/messages`, {
    method: "POST",
    headers: { ...bearer(token), "Content-Type": "application/json" },
    body: JSON.stringify({ recipient, message }),
  });
}

/** 댓글에 공개 답글 */
export async function replyToComment(token: string, commentId: string, message: string): Promise<void> {
  if (MOCK && token.startsWith("mock")) {
    console.log("[autodm:mock] 답글 →", commentId, message);
    return;
  }
  await ig(`${GRAPH}/${commentId}/replies`, {
    method: "POST",
    headers: { ...bearer(token), "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
}

