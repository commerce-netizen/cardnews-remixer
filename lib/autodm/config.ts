import { z } from "zod";
import { LIMITS, defaultConfig, type AutomationConfig } from "./types";

/**
 * 자동 DM 공통 설정. 켜기/끄기·인스타 앱 정보는 관리자 화면에서 (lib/autodm/settings.ts).
 * - AUTODM_APP_URL (선택) : 이 사이트 주소 (없으면 요청 주소로)
 * - AUTODM_MOCK=1 (개발용) : 인스타 없이 가짜 계정·가짜 발송으로 화면 확인
 */
export const MOCK = process.env.AUTODM_MOCK === "1";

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
  postScope: z.enum(["specific", "all", "next"]),
  mediaIds: z.array(z.string().max(64)).max(50),
  matchMode: z.enum(["keywords", "any"]),
  keywords: z.array(text(LIMITS.keyword)).max(LIMITS.keywords),
  reply: text(LIMITS.reply),
  dmText: text(LIMITS.dmText),
  buttonTitle: text(LIMITS.buttonTitle),
  buttonUrl: z.string().trim().max(2000),
  armedAt: z.string().max(40).nullish(),
  boundAt: z.string().max(40).nullish(),
});

/** 저장 전에 정리하고, 켜려면 꼭 필요한 칸이 비었는지 알려 준다 */
export function cleanConfig(input: unknown): { config: AutomationConfig; problems: string[] } {
  const raw = (input ?? {}) as Partial<AutomationConfig>;
  // 예전 저장분(matchMode 없음): 키워드가 있으면 키워드 모드, 비었으면 아무 댓글
  const legacy = raw.matchMode ? {} : { matchMode: raw.keywords?.length ? "keywords" : "any" };
  const parsed = schema.safeParse({ ...defaultConfig(), ...raw, ...legacy });
  if (!parsed.success) return { config: defaultConfig(), problems: ["설정 값이 올바르지 않아요. 새로 고침 후 다시 해 주세요."] };
  const c: AutomationConfig = { ...parsed.data };
  c.keywords = [...new Set(c.keywords.map((k) => k.trim()).filter(Boolean))];
  c.reply = c.reply.trim();
  c.buttonTitle = c.buttonTitle.trim();
  if (c.buttonUrl && !/^https?:\/\//i.test(c.buttonUrl)) c.buttonUrl = `https://${c.buttonUrl}`;
  if (c.postScope === "all" || c.postScope === "next") c.mediaIds = [];
  if (c.postScope !== "next") c.armedAt = null;

  const problems: string[] = [];
  if (c.matchMode === "keywords" && c.keywords.length === 0) problems.push("키워드를 하나 이상 넣거나 '아무 댓글이나'를 골라 주세요.");
  if (c.postScope === "specific" && c.mediaIds.length === 0) problems.push("자동 DM을 보낼 게시물을 골라 주세요.");
  if (!c.dmText.trim()) problems.push("보낼 DM 내용을 넣어 주세요.");
  if (c.buttonTitle && !c.buttonUrl) problems.push("링크 버튼 주소를 넣어 주세요.");
  if (c.buttonUrl && !c.buttonTitle) problems.push("링크 버튼 이름을 넣어 주세요.");
  if (c.buttonUrl && !/^https:\/\/[^\s.]+\.[^\s]+$/i.test(c.buttonUrl)) problems.push("링크 주소를 확인해 주세요. (https:// 로 시작)");
  return { config: c, problems };
}

/**
 * '다음 게시물' 대기 시작 시각. 켜져 있고 아직 안 붙었으면 armedAt을 남긴다.
 * 이미 대기 중이면 그대로 두고(고칠 때마다 다시 기다리지 않게), 꺼지면 지운다.
 */
export function armNext(config: AutomationConfig, enabled: boolean, prev?: AutomationConfig | null): AutomationConfig {
  if (config.postScope !== "next") return { ...config, armedAt: null };
  if (!enabled) return { ...config, armedAt: null };
  const keep = prev?.postScope === "next" && prev.armedAt ? prev.armedAt : null;
  return { ...config, armedAt: keep ?? new Date().toISOString(), boundAt: null };
}
