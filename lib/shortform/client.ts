"use client";

/**
 * 숏폼 영상 — 브라우저에서 하는 일
 *  - 원본 영상에서 장면 캡처 (대본용 작은 사진 + 힉스필드 편집용 큰 사진)
 *  - 자막 그리기 (상단 제목 · 장면 자막 · [광고] · 마지막 댓글 안내)
 *  - 자막 얹은 영상 녹화 (캔버스 + 원본 소리 → mp4, 안 되는 브라우저는 webm)
 */

export type Sub = { start: number; end: number; text: string };
export type Overlay = { hook: string[]; subtitles: Sub[]; cta: string; ad: boolean };

export const W = 1080;
export const H = 1920;
const CTA_SECONDS = 2.5;

export function loadVideo(src: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = src;
    const t = setTimeout(() => reject(new Error("영상을 열지 못했어요.")), 45_000);
    v.onloadeddata = () => {
      clearTimeout(t);
      resolve(v);
    };
    v.onerror = () => {
      clearTimeout(t);
      reject(new Error("영상을 열지 못했어요. 다른 릴스로 시도하거나 영상 파일을 직접 올려 주세요."));
    };
  });
}

function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      v.removeEventListener("seeked", done);
      resolve();
    };
    v.addEventListener("seeked", done);
    v.currentTime = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.05));
  });
}

function grab(v: HTMLVideoElement, maxW: number, q: number): string {
  const scale = Math.min(1, maxW / v.videoWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(v.videoWidth * scale);
  c.height = Math.round(v.videoHeight * scale);
  c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}

export type Frame = { t: number; small: string; big: string };

/** 장면 n장 — 고르게 나눠서 캡처 */
export async function captureFrames(v: HTMLVideoElement, n = 8, upTo = v.duration): Promise<Frame[]> {
  const out: Frame[] = [];
  const d = upTo || v.duration || 10;
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) * d) / n;
    await seek(v, t);
    out.push({ t, small: grab(v, 480, 0.7), big: grab(v, 1080, 0.9) });
  }
  return out;
}

/** 앱 글꼴(Pretendard)의 실제 이름 — next/font 가 바꿔 둔 이름을 읽는다 */
function fontFamily(): string {
  const f = getComputedStyle(document.body).fontFamily;
  return f || "sans-serif";
}

function strokeText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill = "#fff", stroke = 10) {
  ctx.font = `800 ${size}px ${fontFamily()}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = stroke;
  ctx.strokeStyle = "rgba(0,0,0,0.92)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/** 긴 자막은 두 줄로 (어절 단위) */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

/** t 초일 때 화면 위에 얹을 자막만 그린다 (투명 배경) */
export function drawOverlay(ctx: CanvasRenderingContext2D, o: Overlay, t: number, duration: number) {
  ctx.clearRect(0, 0, W, H);
  // 상단 제목 (내내)
  o.hook.forEach((line, i) => strokeText(ctx, line, W / 2, 250 + i * 86, 66, i === 1 ? "#FFE14D" : "#fff", 12));
  // [광고] 표시 (대가성 표기)
  if (o.ad) {
    ctx.font = `700 30px ${fontFamily()}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillText("[광고]", W - 48, 120);
  }
  const ctaOn = duration > 0 && t >= duration - CTA_SECONDS;
  if (ctaOn) {
    const size = 60;
    ctx.font = `800 ${size}px ${fontFamily()}`;
    const tw = ctx.measureText(o.cta).width;
    const y = H * 0.64;
    ctx.fillStyle = "#D6FF3A";
    const pad = 30;
    ctx.beginPath();
    ctx.roundRect(W / 2 - tw / 2 - pad, y - size * 0.9, tw + pad * 2, size * 1.8, 22);
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(o.cta, W / 2, y + 2);
    return;
  }
  const s = o.subtitles.find((x) => t >= x.start && t < x.end);
  if (s) {
    ctx.font = `800 56px ${fontFamily()}`;
    const lines = wrap(ctx, s.text, W - 160);
    lines.forEach((l, i) => strokeText(ctx, l, W / 2, H * 0.64 + (i - (lines.length - 1) / 2) * 72, 56, "#fff", 10));
  }
}

/** 영상 원본 비율 그대로 1080×1920 에 꽉 채워 그리기 */
function drawCover(ctx: CanvasRenderingContext2D, v: HTMLVideoElement) {
  const s = Math.max(W / v.videoWidth, H / v.videoHeight);
  const w = v.videoWidth * s;
  const h = v.videoHeight * s;
  ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
}

function pickMime(): { mime: string; ext: string } {
  const list = [
    ["video/mp4;codecs=avc1.640028,mp4a.40.2", "mp4"],
    ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "mp4"],
    ["video/mp4", "mp4"],
    ["video/webm;codecs=vp9,opus", "webm"],
    ["video/webm", "webm"],
  ];
  for (const [mime, ext] of list) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  throw new Error("이 브라우저는 영상 저장을 지원하지 않아요. 크롬(PC)에서 다시 시도해 주세요.");
}

/** 자막 얹은 영상 녹화 — 영상 길이만큼 걸린다 (실시간) */
export async function renderWithOverlay(src: string, o: Overlay, onProgress: (f: number) => void): Promise<{ blob: Blob; ext: string }> {
  const { mime, ext } = pickMime();
  const v = await loadVideo(src);
  v.muted = false;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const layer = document.createElement("canvas");
  layer.width = W;
  layer.height = H;
  const lctx = layer.getContext("2d")!;

  const stream = canvas.captureStream(30);
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();
  ac.createMediaElementSource(v).connect(dest); // 스피커로는 안 나감
  dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));

  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()));

  const draw = () => {
    drawCover(ctx, v);
    drawOverlay(lctx, o, v.currentTime, v.duration);
    ctx.drawImage(layer, 0, 0);
    onProgress(Math.min(1, v.currentTime / (v.duration || 1)));
  };
  draw();
  rec.start(500);
  await v.play();
  await new Promise<void>((resolve) => {
    const tick = () => {
      draw();
      if (v.ended) return resolve();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    v.onended = () => resolve();
  });
  draw();
  rec.stop();
  await stopped;
  await ac.close();
  return { blob: new Blob(chunks, { type: mime.split(";")[0] }), ext };
}

/** 힉스필드 요청이 끝날 때까지 기다리기 */
export async function poll(
  id: string,
  opts: { every?: number; maxMs?: number; onTick?: (status: string) => void; signal?: AbortSignal } = {},
): Promise<{ url: string; urls: string[] }> {
  const every = opts.every ?? 4000;
  const end = Date.now() + (opts.maxMs ?? 20 * 60_000);
  while (Date.now() < end) {
    if (opts.signal?.aborted) throw new Error("취소했어요.");
    const res = await fetch(`/api/shortform/status?id=${encodeURIComponent(id)}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || "진행 상태를 확인하지 못했어요.");
    opts.onTick?.(j.status);
    if (j.status === "completed" && j.url) return { url: j.url, urls: j.urls ?? [j.url] };
    if (j.status === "failed") throw new Error("힉스필드에서 만들지 못했어요. 다시 눌러 주세요." + (j.error ? ` (${j.error})` : ""));
    if (j.status === "nsfw") throw new Error("힉스필드가 안전 기준 때문에 만들지 않았어요. 다른 릴스로 시도해 주세요.");
    if (j.status === "canceled") throw new Error("요청이 취소됐어요.");
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error("너무 오래 걸려요. 잠시 뒤 '이어서 보기'로 다시 확인해 주세요.");
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "처리 중 문제가 생겼어요. 잠시 뒤 다시 눌러 주세요.");
  return j as T;
}
