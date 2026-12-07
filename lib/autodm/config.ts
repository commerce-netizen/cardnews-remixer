import { z } from "zod";
import { LIMITS, defaultConfig, type AutomationConfig } from "./types";

/**
 * 자동 DM 서버 설정 (환경변수).
 * - INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET : Meta 개발자 앱의 'Instagram 로그인' 앱 ID·시크릿
 * - INSTAGRAM_WEBHOOK_VERIFY_TOKEN          : 웹훅 등록할 때 Meta 화면에 똑같이 적는 아무 문자열
 * - AUTODM_APP_URL (선택)                    : 이 사이트 주소 (없으면 요청 주소로)
 * - NEXT_PUBLIC_ENABLE_AUTODM=1             : 맨 위 '자동 DM' 탭 보이기 (없거나 0이면 기능 전체 꺼짐)
 * - AUTODM_MOCK=1 (개발용)                    : 인스타 없이 가짜 계정·가짜 발송으로 화면 확인
 */
export const GRAPH_VERSION = process.env.INSTAGRAM_GRAPH_VERSION || "v23.0";
export const GRAPH = `https://graph.instagram.com/${GRAPH_VERSION}`;

export const MOCK = process.env.AUTODM_MOCK === "1";

export function appCreds(): { id: string; secret: string } | null {
  const id = process.env.INSTAGRAM_APP_ID;
  const secret = process.env.INSTAGRAM_APP_SECRET;
  return id && secret ? { id, secret } : null;
}

export const featureOn = () => process.env.NEXT_PUBLIC_ENABLE_AUTODM === "1" || MOCK;

export function appUrl(req?: Request): string {
  const env = process.env.AUTODM_APP_URL?.replace(/\/+$/, "");
  if (env) return env;
  if (req) {
    const u = new URL(req.url);
    const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
    const host = req.headers.get("x-forwarded-host") ?? u.host;
    return `${proto}://${host}`;
  }
  return "http://localhost:3000";
}

const text = (max: number) => z.string().max(max * 4).transform((s) => s.slice(0, max));

const schema = z.object({
  postScope: z.enum(["specific", "all"]),
  mediaIds: z.array(z.string().max(64)).max(50),
  keywords: z.array(text(LIMITS.keyword)).max(LIMITS.keywords),
  reply: text(LIMITS.reply),
  dmText: text(LIMITS.dmText),
  buttonTitle: text(LIMITS.buttonTitle),
  buttonUrl: z.string().trim().max(2000),
});

/** 저장 전에 정리하고, 켜려면 꼭 필요한 칸이 비었는지 알려 준다 */
export function cleanConfig(input: unknown): { config: AutomationConfig; problems: string[] } {
  const parsed = schema.safeParse({ ...defaultConfig(), ...(input as object) });
  if (!parsed.success) return { config: defaultConfig(), problems: ["설정 값이 올바르지 않아요. 새로 고침 후 다시 해 주세요."] };
  const c: AutomationConfig = { ...parsed.data };
  c.keywords = [...new Set(c.keywords.map((k) => k.trim()).filter(Boolean))];
  c.reply = c.reply.trim();
  c.buttonTitle = c.buttonTitle.trim();
  if (c.buttonUrl && !/^https?:\/\//i.test(c.buttonUrl)) c.buttonUrl = `https://${c.buttonUrl}`;
  if (c.postScope === "all") c.mediaIds = [];

  const problems: string[] = [];
  if (c.postScope === "specific" && c.mediaIds.length === 0) problems.push("자동 DM을 보낼 게시물을 골라 주세요.");
  if (!c.dmText.trim()) problems.push("보낼 DM 내용을 넣어 주세요.");
  if (c.buttonTitle && !c.buttonUrl) problems.push("링크 버튼 주소를 넣어 주세요.");
  if (c.buttonUrl && !c.buttonTitle) problems.push("링크 버튼 이름을 넣어 주세요.");
  if (c.buttonUrl && !/^https:\/\/[^\s.]+\.[^\s]+$/i.test(c.buttonUrl)) problems.push("링크 주소를 확인해 주세요. (https:// 로 시작)");
  return { config: c, problems };
}
