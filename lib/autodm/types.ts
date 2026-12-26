/**
 * 자동 DM — 화면과 서버가 같이 쓰는 모양.
 * 이 기능은 lib/autodm · app/autodm · app/api/autodm · app/api/webhooks/instagram · components/autodm 에만 있다.
 * (사진 생성기 다른 기능은 이 파일들을 쓰지 않는다 → 문제가 생기면 탭만 숨기거나 폴더째 빼면 된다)
 */

/** 어떤 게시물 댓글을 볼지: 고른 게시물만 / 모든 게시물 / 다음에 올릴 게시물 (올리면 그 게시물로 고정) */
export type PostScope = "specific" | "all" | "next";

/** 어떤 댓글에 보낼지: 키워드가 든 댓글만 / 아무 댓글이나 */
export type MatchMode = "keywords" | "any";

export type AutomationConfig = {
  postScope: PostScope;
  mediaIds: string[];
  /** 'any'면 키워드와 상관없이 모든 댓글에 보낸다 */
  matchMode: MatchMode;
  /** matchMode 'keywords'에서 쓰는 키워드 (예전 저장분: 비어 있으면 아무 댓글) */
  keywords: string[];
  /** 댓글에 공개 답글 (비우면 안 단다) */
  reply: string;
  /** 보낼 DM */
  dmText: string;
  /** 링크 버튼 (선택) */
  buttonTitle: string;
  buttonUrl: string;
  /** postScope 'next' — 이 시각 뒤에 올라온 첫 게시물에 붙는다 (서버가 켤 때 기록) */
  armedAt?: string | null;
  /** 'next'로 대기하다가 실제 게시물에 붙은 시각 (화면 안내용) */
  boundAt?: string | null;
};

export type Automation = {
  id: string;
  accountId: string;
  name: string;
  enabled: boolean;
  config: AutomationConfig;
  sentCount: number;
  createdAt: string;
  updatedAt: string;
};

export type Account = {
  id: string;
  igUserId: string;
  username: string;
  name?: string | null;
  picture?: string | null;
  status: "active" | "expired" | "disconnected";
  tokenExpiresAt?: string | null;
  connectedAt: string;
};

export type Media = {
  id: string;
  caption?: string;
  mediaType?: string;
  thumb?: string;
  permalink?: string;
  timestamp?: string;
};

export const LIMITS = {
  keywords: 20,
  keyword: 40,
  reply: 300,
  /** 인스타 버튼 메시지 글자 한도 */
  dmText: 640,
  buttonTitle: 20,
} as const;

export function defaultConfig(): AutomationConfig {
  return {
    postScope: "next",
    mediaIds: [],
    matchMode: "any",
    keywords: [],
    reply: "DM으로 보내드렸어요! 확인해 주세요 😊",
    dmText: "",
    buttonTitle: "",
    buttonUrl: "",
    armedAt: null,
    boundAt: null,
  };
}
