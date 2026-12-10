import { UserFacingError } from "@/lib/errors";

/**
 * 힉스필드 공식 API (https://docs.higgsfield.ai) — 서버에서만 부른다 (키를 브라우저에 보내지 않는다).
 *  인증: Authorization: Key {키ID}:{시크릿}  /  요청: POST https://api.higgsfield.ai/{모델 경로}
 *  응답: { status, request_id, status_url } → status_url 을 조회해 completed 면 images[]/video.url
 * SHORTFORM_MOCK=1 이면 실제로 부르지 않고 넣은 주소를 그대로 결과로 돌려준다 (화면 확인용).
 */
const BASE = "https://api.higgsfield.ai";
export const MOCK = process.env.SHORTFORM_MOCK === "1";

export const MODELS = {
  /** 한 장면 사진을 한국 사람·배경으로 바꾸고 글자 지우기 */
  edit: process.env.HF_EDIT_MODEL || "alibaba/qwen-image-3/edit",
  /** 원본 영상 움직임 그대로 + 바꾼 사진의 사람·배경으로 (젠주츠) */
  genjutsu: process.env.HF_GENJUTSU_MODEL || "higgsfield/genjutsu/motion-transfer/v1.0",
};

export class HfError extends UserFacingError {
  constructor(msg: string, public status = 502) {
    super(msg);
  }
}

export type HfStatus = "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";
export type HfResult = { status: HfStatus; url?: string; urls?: string[]; error?: string | null };

function auth(key: string) {
  return { Authorization: `Key ${key}` };
}

async function call(key: string, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(path.startsWith("http") ? path : `${BASE}/${path.replace(/^\//, "")}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...auth(key), ...init.headers },
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  if (res.ok) return res;
  const body = await res.text().catch(() => "");
  console.error("[hf]", res.status, path, body.slice(0, 400));
  if (res.status === 401) throw new HfError("힉스필드 API 키가 맞지 않아요. 마이페이지에서 키를 다시 넣어 주세요.", 401);
  if (res.status === 402 || /balance|insufficient|credit/i.test(body))
    throw new HfError("힉스필드 API 잔액이 부족해요. console.higgsfield.ai 에서 충전한 뒤 다시 눌러 주세요.", 402);
  if (res.status === 429) throw new HfError("힉스필드에 요청이 몰려 있어요. 30초 뒤 다시 눌러 주세요.", 429);
  if (res.status === 422 || res.status === 400) throw new HfError("힉스필드가 이 영상·사진을 받지 못했어요. 다른 게시물로 시도해 주세요.", 400);
  throw new HfError("힉스필드 서버와 연결이 잠깐 끊겼어요. 잠시 뒤 다시 눌러 주세요.");
}

/** 키가 맞는지 — 비용 없는 견적 조회로 확인 */
export async function checkKey(key: string): Promise<void> {
  if (MOCK) return;
  await call(key, `estimate/${MODELS.edit}`, {
    method: "POST",
    body: JSON.stringify({ prompt: "test", image_urls: ["https://example.com/a.jpg"] }),
  }).catch((e) => {
    if (e instanceof HfError && e.status === 401) throw e;
    // 견적 형식 오류 등은 키 문제 아님 → 통과
  });
}

/** 예상 비용(달러) */
export async function estimate(key: string, model: string, input: Record<string, unknown>): Promise<number | null> {
  if (MOCK) return 1.2;
  try {
    const res = await call(key, `estimate/${model}`, { method: "POST", body: JSON.stringify(input) });
    const j = (await res.json()) as { usd?: string | number };
    const n = Number(j.usd);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** 파일 올리기 — 서버가 가진 바이트를 힉스필드 저장소에 올리고 공개 주소를 받는다 */
export async function uploadBytes(key: string, data: ArrayBuffer | Uint8Array, contentType: string): Promise<string> {
  if (MOCK) return `mock://upload/${contentType}/${data.byteLength}`;
  const up = await presign(key, contentType);
  const put = await fetch(up.upload_url, {
    method: "PUT",
    headers: up.upload_headers ?? { "Content-Type": contentType },
    body: data as BodyInit,
    signal: AbortSignal.timeout(60_000),
  });
  if (!put.ok) {
    console.error("[hf] upload", put.status, await put.text().catch(() => ""));
    throw new HfError("영상을 힉스필드에 올리지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  }
  return up.public_url;
}

export type Presigned = { public_url: string; upload_url: string; upload_headers?: Record<string, string> };

export async function presign(key: string, contentType: string): Promise<Presigned> {
  const res = await call(key, "files/generate-upload-url", { method: "POST", body: JSON.stringify({ content_type: contentType }) });
  return (await res.json()) as Presigned;
}

/** 생성 요청 → request_id */
export async function submit(key: string, model: string, input: Record<string, unknown>): Promise<string> {
  if (MOCK) {
    const src = (input.video_url as string) || ((input.image_urls as string[]) ?? [])[0] || "";
    return `mock_${Buffer.from(JSON.stringify({ model, src })).toString("base64url")}`;
  }
  const res = await call(key, model, { method: "POST", body: JSON.stringify(input) });
  const j = (await res.json()) as { request_id?: string };
  if (!j.request_id) throw new HfError("힉스필드가 요청을 받지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  return j.request_id;
}

export function isRequestId(id: string): boolean {
  return MOCK && id.startsWith("mock_") ? /^[A-Za-z0-9_-]{8,8000}$/.test(id) : /^[A-Za-z0-9_-]{8,400}$/.test(id);
}

/** 진행 상태 + 결과 주소 */
export async function status(key: string, id: string): Promise<HfResult> {
  if (!isRequestId(id)) throw new HfError("잘못된 요청 번호예요.", 400);
  if (id.startsWith("mock_")) {
    const { src } = JSON.parse(Buffer.from(id.slice(5), "base64url").toString()) as { src: string };
    return { status: "completed", url: src, urls: [src] };
  }
  const res = await call(key, `requests/${id}/status`, { method: "GET" });
  const j = (await res.json()) as {
    status: HfStatus;
    images?: { url: string }[];
    video?: { url: string };
    error?: string | null;
  };
  const urls = j.images?.map((i) => i.url) ?? (j.video?.url ? [j.video.url] : []);
  return { status: j.status, url: urls[0], urls, error: j.error ?? null };
}
