"use client";

/**
 * 숏폼 영상 — 브라우저에서 하는 일
 *  - 원본 영상에서 장면 캡처 (대본·글자 위치 찾기용)
 *  - 원본 글자 가리기 (블러) + 새 자막 그리기 (상단 제목 · 장면 자막 · [광고] · 마지막 댓글 안내)
 *  - 자막 얹은 영상 녹화 (캔버스 + 원본 소리 → mp4, 안 되는 브라우저는 webm)
 */

export type Sub = { start: number; end: number; text: string };
export type Box = { x: number; y: number; w: number; h: number; kind?: string };
export type Overlay = { hook: string[]; subtitles: Sub[]; cta: string; ad: boolean; boxes: Box[] };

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

export type Frame = { t: number; small: string };

/** 장면 n장 — 고르게 나눠서 캡처 */
export async function captureFrames(v: HTMLVideoElement, n = 8, upTo = v.duration): Promise<Frame[]> {
  const out: Frame[] = [];
  const d = upTo || v.duration || 10;
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) * d) / n;
    await seek(v, t);
    out.push({ t, small: grab(v, 512, 0.75) });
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
export function drawOverlay(ctx: CanvasRenderingContext2D, o: Overlay, t: number, duration: number, subY = H * 0.64) {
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
    const y = subY;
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
    lines.forEach((l, i) => strokeText(ctx, l, W / 2, subY + (i - (lines.length - 1) / 2) * 72, 56, "#fff", 10));
  }
}

/** 영상을 1080×1920 에 꽉 채울 때의 위치 */
function coverRect(v: HTMLVideoElement) {
  const sc = Math.max(W / v.videoWidth, H / v.videoHeight);
  const w = v.videoWidth * sc;
  const h = v.videoHeight * sc;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

let work: HTMLCanvasElement | null = null;
let tiny: HTMLCanvasElement | null = null;

/**
 * 원본 글자 지우기 — 글자 영역 안쪽 픽셀은 아예 안 쓰고,
 * 바로 위·아래 배경 띠를 늘려 채운 뒤 세로로 부드럽게 이어 준다 (글자 흔적이 안 남음).
 */
function eraseBoxes(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, boxes: Box[]) {
  if (!boxes.length) return;
  const r = coverRect(v);
  work ??= document.createElement("canvas");
  tiny ??= document.createElement("canvas");
  const wctx = work.getContext("2d")!;
  const tctx = tiny.getContext("2d")!;
  for (const b of boxes) {
    const x = Math.max(0, Math.round(r.x + b.x * r.w));
    const y = Math.max(0, Math.round(r.y + b.y * r.h));
    const w = Math.min(W - x, Math.round(b.w * r.w));
    const h = Math.min(H - y, Math.round(b.h * r.h));
    if (w < 4 || h < 4) continue;
    const strip = Math.max(4, Math.round(Math.min(40, h * 0.15)));
    const hasTop = y - strip >= 0;
    const hasBottom = y + h + strip <= H;
    work.width = w;
    work.height = h;
    if (hasTop && hasBottom) {
      wctx.drawImage(ctx.canvas, x, y - strip, w, strip, 0, 0, w, Math.ceil(h / 2));
      wctx.drawImage(ctx.canvas, x, y + h, w, strip, 0, Math.floor(h / 2), w, Math.ceil(h / 2));
    } else if (hasTop) {
      wctx.drawImage(ctx.canvas, x, y - strip, w, strip, 0, 0, w, h);
    } else if (hasBottom) {
      wctx.drawImage(ctx.canvas, x, y + h, w, strip, 0, 0, w, h);
    } else {
      wctx.drawImage(ctx.canvas, x, y, w, h, 0, 0, w, h);
    }
    // 아주 작게 줄였다 키우기 → 가로는 배경 색 흐름 유지, 세로는 위→아래 자연스럽게
    const tw = Math.max(2, Math.round(w / 24));
    const th = hasTop && hasBottom ? 3 : 2;
    tiny.width = tw;
    tiny.height = th;
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(work, 0, 0, w, h, 0, 0, tw, th);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(18, h / 4));
    ctx.clip();
    ctx.drawImage(tiny, 0, 0, tw, th, x, y, w, h);
    ctx.restore();
  }
}

/** 새 장면 자막 높이 — 원본 자막이 있던 자리(화면 아래쪽 절반)에 얹어 그 자리를 덮는다 */
export function subtitleY(v: HTMLVideoElement | null, boxes: Box[]): number {
  const sub = boxes.filter((b) => b.kind === "subtitle" && b.y + b.h / 2 > 0.45).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!sub || !v?.videoWidth) return H * 0.64;
  const r = coverRect(v);
  return Math.min(H * 0.84, Math.max(H * 0.5, r.y + (sub.y + sub.h / 2) * r.h));
}

/** 한 장면 완성본 그리기: 원본 → 글자 가리기 → 새 자막 */
export function drawComposite(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, v: HTMLVideoElement, o: Overlay) {
  const r = coverRect(v);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(v, r.x, r.y, r.w, r.h);
  eraseBoxes(ctx, v, o.boxes);
  drawOverlay(layer.getContext("2d")!, o, v.currentTime, v.duration || 0, subtitleY(v, o.boxes));
  ctx.drawImage(layer, 0, 0);
}

export function makeLayer(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  return c;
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
  const layer = makeLayer();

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
    drawComposite(ctx, layer, v, o);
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

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "처리 중 문제가 생겼어요. 잠시 뒤 다시 눌러 주세요.");
  return j as T;
}
