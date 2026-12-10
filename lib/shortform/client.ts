"use client";

import { detectText, type Sample, type TextBox } from "./detect";

/**
 * 숏폼 영상 — 브라우저에서 하는 일
 *  - 원본 영상 분석: 원본 자막·제목이 "어디에, 언제" 있었는지 + 워터마크·[광고] 같은 고정 표시 (픽셀 분석, AI 안 씀)
 *  - 원본 자막 자리 위에 배경 있는 새 한국어 자막을 덮어 얹고, 작은 고정 표시는 지운다
 *  - 자막 얹은 영상 녹화 (캔버스 + 원본 소리 → mp4, 안 되는 브라우저는 webm)
 */

export type Sub = { start: number; end: number; text: string };
export type Box = TextBox;
export type Overlay = { hook: string[]; subtitles: Sub[]; cta: string; ad: boolean; boxes: Box[] };

export const W = 1080;
export const H = 1920;
export const CTA_SECONDS = 2.5;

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

/** 원하는 시점으로 옮기고, 그 장면이 실제로 그려질 때까지 기다린다 (seeked 직후엔 이전 장면이 남아 있을 수 있음) */
function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 1500);
    const onSeeked = () => {
      v.removeEventListener("seeked", onSeeked);
      if ("requestVideoFrameCallback" in v) {
        v.requestVideoFrameCallback(() => finish());
        // 일부 브라우저는 멈춘 영상에서 콜백이 늦게 와서, 두 프레임 뒤엔 그냥 진행
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(finish, 60)));
      } else setTimeout(finish, 80);
    };
    v.addEventListener("seeked", onSeeked);
    v.currentTime = Math.min(Math.max(0, t), Math.max(0, v.duration - 0.05));
  });
}

function grab(v: HTMLVideoElement, maxW: number, q: number, boxes: Box[] = []): string {
  const scale = Math.min(1, maxW / v.videoWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(v.videoWidth * scale);
  c.height = Math.round(v.videoHeight * scale);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(v, 0, 0, c.width, c.height);
  // 원본 자막 자리에 빨간 테두리 + 번호 (AI가 '이 자리 글'을 읽고 각색하게)
  boxes.forEach((b, i) => {
    ctx.strokeStyle = "#ff2a2a";
    ctx.lineWidth = 3;
    ctx.strokeRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height);
    ctx.fillStyle = "#ff2a2a";
    ctx.font = "bold 20px sans-serif";
    ctx.fillText(String(i + 1), b.x * c.width + 4, b.y * c.height - 4);
  });
  return c.toDataURL("image/jpeg", q);
}

export type Frame = { t: number; small: string };

/**
 * 원본 영상 분석 — 초당 몇 장씩 작게 훑어서 글자 자리를 찾고, AI용 장면 사진도 만든다
 */
export async function analyzeVideo(v: HTMLVideoElement, onProgress?: (f: number) => void): Promise<{ boxes: Box[]; frames: Frame[] }> {
  const d = v.duration || 10;
  const fps = d <= 20 ? 4 : d <= 45 ? 3 : 2;
  const n = Math.max(8, Math.round(d * fps));
  const sw = 192;
  const sh = Math.round((sw * v.videoHeight) / v.videoWidth);
  const c = document.createElement("canvas");
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) * d) / n;
    await seek(v, t);
    ctx.drawImage(v, 0, 0, sw, sh);
    samples.push({ t, w: sw, h: sh, data: ctx.getImageData(0, 0, sw, sh).data });
    onProgress?.((i + 1) / n);
  }
  const boxes = detectText(samples, d);
  // AI에게 보여 줄 장면: 원본 자막이 바뀌는 시점마다 + 고르게
  const subs = boxes.filter((b) => b.kind === "subtitle");
  const times = new Set<number>();
  for (const b of subs) times.add(+((b.start + Math.min(b.end, b.start + 1.2)) / 2).toFixed(2));
  const even = Math.min(10, Math.max(6, Math.round(d / 2)));
  for (let i = 0; i < even; i++) times.add(+(((i + 0.5) * d) / even).toFixed(2));
  const list = [...times].sort((a, b) => a - b).slice(0, 16);
  const frames: Frame[] = [];
  for (const t of list) {
    await seek(v, t);
    frames.push({ t, small: grab(v, 480, 0.72, subs.filter((b) => t >= b.start && t <= b.end)) });
  }
  return { boxes, frames };
}

/** 앱 글꼴(Pretendard)의 실제 이름 */
function fontFamily(): string {
  return getComputedStyle(document.body).fontFamily || "sans-serif";
}

/** 긴 자막은 줄바꿈 (어절 단위) */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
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

/** 영상을 1080×1920 에 꽉 채울 때의 위치 */
type Rect = { x: number; y: number; w: number; h: number };
function coverRect(vw: number, vh: number): Rect {
  const sc = Math.max(W / vw, H / vh);
  const w = vw * sc;
  const h = vh * sc;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}
const toCanvas = (r: Rect, b: Box): Rect => ({ x: r.x + b.x * r.w, y: r.y + b.y * r.h, w: b.w * r.w, h: b.h * r.h });

type Style = { bg: string; fg: string; accent?: string; size: number };
const SUB_STYLE: Style = { bg: "#ffffff", fg: "#111111", size: 54 };
const HOOK_STYLE: Style = { bg: "#111111", fg: "#ffffff", accent: "#FFE14D", size: 62 };
const CTA_STYLE: Style = { bg: "#D6FF3A", fg: "#111111", size: 56 };

/**
 * 배경 있는 글 상자 — cover(원본 글자 자리)가 있으면 그걸 다 덮을 만큼 크게, 화면 가운데 기준 좌우 대칭으로
 */
function textBlock(ctx: CanvasRenderingContext2D, lines: string[], st: Style, centerY: number, cover?: Rect) {
  if (!lines.length) return;
  ctx.font = `800 ${st.size}px ${fontFamily()}`;
  const lineH = st.size * 1.28;
  const padX = 34;
  const padY = 20;
  const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
  let half = tw / 2 + padX;
  let top = centerY - (lines.length * lineH) / 2 - padY;
  let bottom = centerY + (lines.length * lineH) / 2 + padY;
  if (cover) {
    half = Math.max(half, Math.abs(cover.x - W / 2) + 18, Math.abs(cover.x + cover.w - W / 2) + 18);
    top = Math.min(top, cover.y - 10);
    bottom = Math.max(bottom, cover.y + cover.h + 10);
  }
  half = Math.min(half, W / 2 - 8);
  ctx.fillStyle = st.bg;
  ctx.beginPath();
  ctx.roundRect(W / 2 - half, top, half * 2, bottom - top, 22);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const mid = (top + bottom) / 2;
  lines.forEach((l, i) => {
    ctx.fillStyle = i === 1 && st.accent ? st.accent : st.fg;
    ctx.fillText(l, W / 2, mid + (i - (lines.length - 1) / 2) * lineH + 2);
  });
}

/** 원본 '제목' 자리 = 영상 대부분 동안 위쪽에 떠 있는 글자 줄 → 새 상단 제목을 거기에 */
function titleBox(boxes: Box[], duration: number): Box | undefined {
  return boxes
    .filter((b) => b.kind === "subtitle" && b.y + b.h / 2 < 0.42 && b.end - b.start >= duration * 0.6)
    .sort((a, b) => a.y - b.y)[0];
}

/**
 * t 초일 때 화면 위에 얹을 것만 그린다 (투명 배경)
 *  - 상단 제목: 원본 제목 자리(있으면)에, 없으면 위쪽에
 *  - 장면 자막: 그 시간에 보이는 원본 자막 자리 위에 덮어서, 없으면 화면 아래쪽 가운데
 *  - 원본 자막 자리인데 새 자막이 없는 순간 → 바로 앞(없으면 뒤) 자막을 계속 보여 줘서 원본이 안 비치게
 *  - 마지막 몇 초: 댓글 안내
 */
export function drawOverlay(ctx: CanvasRenderingContext2D, o: Overlay, t: number, duration: number, vw: number, vh: number) {
  ctx.clearRect(0, 0, W, H);
  const r = coverRect(vw, vh);
  const title = titleBox(o.boxes, duration);
  const slots = o.boxes.filter((b) => b.kind === "subtitle" && b !== title && t >= b.start && t < b.end).map((b) => toCanvas(r, b));

  // 상단 제목
  if (o.hook.some(Boolean)) {
    const tr = title ? toCanvas(r, title) : undefined;
    ctx.font = `800 ${HOOK_STYLE.size}px ${fontFamily()}`;
    textBlock(ctx, o.hook.filter(Boolean), HOOK_STYLE, tr ? tr.y + tr.h / 2 : 250, tr);
  } else if (title && t >= title.start && t < title.end) {
    textBlock(ctx, [" "], SUB_STYLE, 0, toCanvas(r, title));
  }

  // [광고]
  if (o.ad) {
    ctx.font = `700 32px ${fontFamily()}`;
    const w = ctx.measureText("[광고]").width + 28;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.beginPath();
    ctx.roundRect(W - 40 - w, 92, w, 52, 12);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("[광고]", W - 40 - w / 2, 119);
  }

  const ctaOn = duration > 0 && t >= duration - CTA_SECONDS;
  let text: string | null = null;
  if (!ctaOn) {
    const s = o.subtitles.find((x) => t >= x.start && t < x.end);
    text = s?.text ?? null;
    if (!text && slots.length) {
      const prev = [...o.subtitles].filter((x) => x.start <= t).sort((a, b) => b.start - a.start)[0];
      const next = o.subtitles.filter((x) => x.start > t).sort((a, b) => a.start - b.start)[0];
      text = (prev ?? next)?.text ?? " ";
    }
  }
  const st = ctaOn ? CTA_STYLE : SUB_STYLE;
  const msg = ctaOn ? o.cta : text;
  if (!msg) return;
  ctx.font = `800 ${st.size}px ${fontFamily()}`;
  const lines = wrap(ctx, msg, W - 180);
  if (slots.length) {
    // 첫 자리에 새 글, 나머지 자리는 같은 배경으로 덮기만
    slots.forEach((sl, i) => textBlock(ctx, i === 0 ? lines : [" "], st, sl.y + sl.h / 2, sl));
  } else {
    textBlock(ctx, lines, st, H * 0.7);
  }
}

let work: HTMLCanvasElement | null = null;
let tiny: HTMLCanvasElement | null = null;

/** 작은 고정 표시(워터마크·아이디·원본 [광고]) 지우기 — 바로 위·아래 배경 띠를 늘려 채우고 부드럽게 */
function eraseMarks(ctx: CanvasRenderingContext2D, r: Rect, boxes: Box[], t: number) {
  work ??= document.createElement("canvas");
  tiny ??= document.createElement("canvas");
  const wctx = work.getContext("2d")!;
  const tctx = tiny.getContext("2d")!;
  for (const b of boxes) {
    if (b.kind === "subtitle" || t < b.start || t >= b.end) continue;
    const c = toCanvas(r, b);
    const x = Math.max(0, Math.round(c.x));
    const y = Math.max(0, Math.round(c.y));
    const w = Math.min(W - x, Math.round(c.w));
    const h = Math.min(H - y, Math.round(c.h));
    if (w < 4 || h < 4) continue;
    const strip = Math.max(4, Math.round(Math.min(30, h * 0.2)));
    const hasTop = y - strip >= 0;
    const hasBottom = y + h + strip <= H;
    work.width = w;
    work.height = h;
    if (hasTop && hasBottom) {
      wctx.drawImage(ctx.canvas, x, y - strip, w, strip, 0, 0, w, Math.ceil(h / 2));
      wctx.drawImage(ctx.canvas, x, y + h, w, strip, 0, Math.floor(h / 2), w, Math.ceil(h / 2));
    } else if (hasTop) wctx.drawImage(ctx.canvas, x, y - strip, w, strip, 0, 0, w, h);
    else if (hasBottom) wctx.drawImage(ctx.canvas, x, y + h, w, strip, 0, 0, w, h);
    else continue;
    const tw = Math.max(2, Math.round(w / 20));
    const th = 3;
    tiny.width = tw;
    tiny.height = th;
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(work, 0, 0, w, h, 0, 0, tw, th);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(14, h / 3));
    ctx.clip();
    ctx.drawImage(tiny, 0, 0, tw, th, x, y, w, h);
    ctx.restore();
  }
}

/** 한 장면 완성본 그리기: 원본 → 작은 표시 지우기 → 새 자막(원본 자막 자리 덮기) */
export function drawComposite(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, v: HTMLVideoElement, o: Overlay) {
  const r = coverRect(v.videoWidth, v.videoHeight);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(v, r.x, r.y, r.w, r.h);
  eraseMarks(ctx, r, o.boxes, v.currentTime);
  drawOverlay(layer.getContext("2d")!, o, v.currentTime, v.duration || 0, v.videoWidth, v.videoHeight);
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
