/**
 * 영상 위에 얹힌 글자(자막·제목·워터마크) 위치 찾기 — 픽셀 분석 (AI 안 씀, 브라우저·노드 공용 순수 함수)
 *
 * 편집 글자의 특징
 *  - 밝은 글자(흰색·노란색) 둘레에 어두운 테두리·그림자·바탕 상자가 붙어 있다 → "밝은 픽셀 + 가까이에 훨씬 어두운 픽셀"
 *  - 화면이 움직여도 같은 자리에 그대로 있다 → 연속된 장면에서 같은 픽셀이 계속 글자처럼 보임
 *  - 가로로 길쭉한 줄 모양, 높이는 화면의 1~9%
 * 이렇게 찾은 줄들을 시간으로 이어 붙여 "어디에, 언제부터 언제까지" 글자가 있었는지 돌려준다.
 */

export type Sample = { t: number; w: number; h: number; data: Uint8ClampedArray };
export type TextBox = { x: number; y: number; w: number; h: number; start: number; end: number; kind?: string };

type Rect = { x0: number; y0: number; x1: number; y1: number };

const lum = (d: Uint8ClampedArray, i: number) => (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;

/** 한 장면의 '글자 같은 픽셀' 지도 */
function textMask(s: Sample): Uint8Array {
  const { w, h, data } = s;
  const L = new Float32Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) L[p] = lum(data, i);
  const m = new Uint8Array(w * h);
  const r = 2;
  for (let y = r; y < h - r; y++) {
    for (let x = r; x < w - r; x++) {
      const p = y * w + x;
      const l = L[p];
      if (l < 185) continue;
      let dark = 255;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) dark = Math.min(dark, L[p + dy * w + dx]);
      if (l - dark >= 95) m[p] = 1;
    }
  }
  return m;
}

/** 가로로 이어 붙이기(글자 사이 빈칸 메우기) 후 덩어리 → 줄 상자 */
function lines(mask: Uint8Array, w: number, h: number, loose = false): Rect[] {
  const gapX = Math.max(3, Math.round(w * 0.035));
  const gapY = 1;
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) {
        if (x - last <= gapX) for (let k = last + 1; k < x; k++) d[y * w + k] = 1;
        d[y * w + x] = 1;
        last = x;
      }
    }
  }
  const d2 = new Uint8Array(d);
  for (let y = gapY; y < h - gapY; y++) for (let x = 0; x < w; x++) if (d[(y - 1) * w + x] && d[(y + 1) * w + x]) d2[y * w + x] = 1;
  // 덩어리 찾기
  const seen = new Uint8Array(w * h);
  const out: Rect[] = [];
  const stack: number[] = [];
  for (let p = 0; p < w * h; p++) {
    if (!d2[p] || seen[p]) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0, on = 0;
    stack.push(p);
    seen[p] = 1;
    while (stack.length) {
      const q = stack.pop()!;
      const x = q % w, y = (q / w) | 0;
      n++;
      if (mask[q]) on++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const nq of [q - 1, q + 1, q - w, q + w]) {
        if (nq < 0 || nq >= w * h || seen[nq] || !d2[nq]) continue;
        if (Math.abs((nq % w) - x) > 1) continue;
        seen[nq] = 1;
        stack.push(nq);
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const hr = bh / h;
    // 글자 줄 모양: 높이 1~9%, 가로가 세로의 1.3배 이상, 픽셀이 너무 빽빽하지도 듬성하지도 않게
    if (hr < 0.008 || hr > 0.09) continue;
    if (bw < bh * 1.3 || bw < w * 0.04) continue;
    const fill = on / (bw * bh);
    if (fill < (loose ? 0.12 : 0.06) || fill > 0.75) continue;
    out.push({ x0, y0, x1, y1 });
  }
  return out;
}

const iou = (a: Rect, b: Rect) => {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1);
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1);
  const i = ix * iy;
  const ar = (r: Rect) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
  return i / (ar(a) + ar(b) - i);
};

/**
 * 장면들(시간순, 같은 크기) → 글자 상자 + 나온 시간
 * 같은 자리에서 연속 2장 이상 나온 줄만 (움직이는 배경의 우연한 밝은 테두리 제외)
 */
export function detectText(samples: Sample[], duration: number): TextBox[] {
  if (samples.length < 2) return [];
  const { w, h } = samples[0];
  const masks = samples.map(textMask);
  // 연속 두 장에서 같은 픽셀이 다 글자처럼 보이면 '고정된 글자'
  const per: Rect[][] = samples.map((_, k) => {
    const a = masks[k];
    const b = masks[k + 1] ?? masks[k - 1];
    const both = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) both[p] = a[p] & b[p];
    return lines(both, w, h);
  });

  type Track = { r: Rect; first: number; last: number; hits: number };
  const tracks: Track[] = [];
  const open: Track[] = [];
  per.forEach((rects, k) => {
    for (const r of rects) {
      const tr = open.find((o) => o.last >= k - 2 && iou(o.r, r) > 0.35);
      if (tr) {
        tr.r = { x0: Math.min(tr.r.x0, r.x0), y0: Math.min(tr.r.y0, r.y0), x1: Math.max(tr.r.x1, r.x1), y1: Math.max(tr.r.y1, r.y1) };
        tr.last = k;
        tr.hits++;
      } else {
        const t: Track = { r, first: k, last: k, hits: 1 };
        open.push(t);
        tracks.push(t);
      }
    }
  });

  const ts = samples.map((s) => s.t);
  const half = (k: number) => ((ts[Math.min(k + 1, ts.length - 1)] - ts[Math.max(k - 1, 0)]) / 2) || 0.25;
  const padX = 0.012;
  const padY = 0.01;
  const boxes = tracks
    .filter((t) => t.hits >= 3)
    .map((t): TextBox => {
      const x = Math.max(0, t.r.x0 / w - padX);
      const y = Math.max(0, t.r.y0 / h - padY);
      return {
        x,
        y,
        w: Math.min(1, (t.r.x1 + 1) / w + padX) - x,
        h: Math.min(1, (t.r.y1 + 1) / h + padY) - y,
        start: t.first === 0 ? 0 : Math.max(0, ts[t.first] - half(t.first)),
        end: t.last === ts.length - 1 ? duration : Math.min(duration, ts[t.last] + half(t.last)),
      };
    });
  // 진짜 자막은 최소 1.5초쯤은 떠 있다 — 그보다 짧게 스친 건 밝은 물체 오탐
  const subs = bridge(mergeBoxes(boxes))
    .filter((b) => b.end - b.start >= Math.min(1.5, duration * 0.3))
    .map((b) => ({ ...b, kind: "subtitle" }));
  return [...subs, ...staticMarks(samples, duration, subs)];
}

/** 같은 자리 자막이 잠깐(1.6초 이하) 끊겼으면 이어 붙인다 */
function bridge(list: TextBox[]): TextBox[] {
  const out: TextBox[] = [];
  for (const b of list.sort((a, c) => a.start - c.start)) {
    const prev = out.find((o) => b.start - o.end <= 1.6 && b.start >= o.start && overlap(o, b) > 0.4);
    if (prev) {
      const x = Math.min(prev.x, b.x), y = Math.min(prev.y, b.y);
      prev.w = Math.max(prev.x + prev.w, b.x + b.w) - x;
      prev.h = Math.max(prev.y + prev.h, b.y + b.h) - y;
      prev.x = x;
      prev.y = y;
      prev.end = Math.max(prev.end, b.end);
    } else out.push({ ...b });
  }
  return out;
}

/** 두 상자가 겹치는 정도 (작은 쪽 기준) */
function overlap(a: TextBox, b: TextBox): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / Math.min(a.w * a.h, b.w * b.h);
}

/**
 * 영상 내내 같은 자리에 붙어 있는 작은 표시(워터마크·아이디·[광고]) —
 * 반투명 흰 글씨라 배경 따라 밝기는 바뀌지만, "주변보다 늘 조금 더 밝다"는 건 변하지 않는다.
 * 장면의 85% 이상에서 주변 평균보다 밝은 픽셀만 모아 글자 줄 모양을 찾는다.
 */
function staticMarks(samples: Sample[], duration: number, subs: TextBox[]): TextBox[] {
  const { w, h } = samples[0];
  const n = samples.length;
  if (n < 6) return [];
  const N = w * h;
  const cnt = new Uint16Array(N);
  const L = new Float32Array(N);
  const r = 4;
  for (const s of samples) {
    for (let p = 0, i = 0; p < N; p++, i += 4) L[p] = lum(s.data, i);
    for (let y = r; y < h - r; y++) {
      for (let x = r; x < w - r; x++) {
        const p = y * w + x;
        let sum = 0;
        for (let dy = -r; dy <= r; dy += 2) for (let dx = -r; dx <= r; dx += 2) sum += L[p + dy * w + dx];
        if (L[p] - sum / 25 > 10) cnt[p]++;
      }
    }
  }
  const m = new Uint8Array(N);
  let on = 0;
  for (let p = 0; p < N; p++) if (cnt[p] / n >= 0.85) (m[p] = 1), on++;
  // 영상이 거의 안 움직이면(삼각대 고정) 배경 무늬까지 걸리므로 건너뜀
  if (on / N > 0.03) return [];
  const pad = 0.012;
  return lines(m, w, h, true)
    .map((r0): TextBox => {
      const x = Math.max(0, r0.x0 / w - pad), y = Math.max(0, r0.y0 / h - pad);
      return { x, y, w: Math.min(1, (r0.x1 + 1) / w + pad) - x, h: Math.min(1, (r0.y1 + 1) / h + pad) - y, start: 0, end: duration, kind: "mark" };
    })
    .filter((b) => b.w < 0.45 && b.h < 0.08 && !subs.some((s) => overlap(s, b) > 0.5));
}

/** 겹치거나 바로 붙은 상자는 하나로 (같은 시간대) */
function mergeBoxes(list: TextBox[]): TextBox[] {
  const out: TextBox[] = [];
  for (const b of list.sort((a, c) => a.start - c.start)) {
    const m = out.find(
      (o) =>
        o.start <= b.end + 0.3 &&
        b.start <= o.end + 0.3 &&
        o.x <= b.x + b.w + 0.05 &&
        b.x <= o.x + o.w + 0.05 &&
        o.y <= b.y + b.h + 0.005 &&
        b.y <= o.y + o.h + 0.005,
    );
    if (m) {
      const x = Math.min(m.x, b.x), y = Math.min(m.y, b.y);
      m.w = Math.max(m.x + m.w, b.x + b.w) - x;
      m.h = Math.max(m.y + m.h, b.y + b.h) - y;
      m.x = x;
      m.y = y;
      m.start = Math.min(m.start, b.start);
      m.end = Math.max(m.end, b.end);
    } else out.push({ ...b });
  }
  return out;
}
