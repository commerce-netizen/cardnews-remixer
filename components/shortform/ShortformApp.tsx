"use client";

import { useEffect, useRef, useState } from "react";
import {
  H,
  W,
  analyzeVideo,
  drawComposite,
  loadVideo,
  makeLayer,
  postJson,
  renderWithOverlay,
  type Box,
  type Overlay,
  type Sub,
} from "@/lib/shortform/client";

type Plan = { boxes: Box[]; hook: string[]; subtitles: Sub[]; caption: string; cta: string; duration: number };
type StepKey = "fetch" | "read";
type StepState = "wait" | "run" | "done" | "fail";

const STEPS: { k: StepKey; label: string }[] = [
  { k: "fetch", label: "원본 영상 가져와서 글자 자리 찾기" },
  { k: "read", label: "자막·캡션 새로 각색하기" },
];
const KIND: Record<string, string> = { subtitle: "원본 자막 자리 (새 자막으로 덮기)", mark: "워터마크·표시 (지우기)", manual: "직접 지정 (지우기)" };

/** 숏폼 영상 — 릴스 링크 + 댓글 키워드 → 원본 글자·워터마크 가리고 한국어 자막 새로 얹은 영상 */
export default function ShortformApp() {
  const [show, setShow] = useState<boolean | null>(null);
  const [url, setUrl] = useState("");
  const [keyword, setKeyword] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [steps, setSteps] = useState<Record<StepKey, StepState>>({ fetch: "wait", read: "wait" });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [ad, setAd] = useState(true);
  const [exporting, setExporting] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [fileOpen, setFileOpen] = useState(false);

  useEffect(() => {
    fetch("/api/shortform/visible")
      .then((r) => r.json())
      .then((j) => setShow(!!j.show))
      .catch(() => setShow(false));
  }, []);

  const set = (k: StepKey, v: StepState) => setSteps((s) => ({ ...s, [k]: v }));

  const start = async () => {
    setError(null);
    setPlan(null);
    setSrc(null);
    setSteps({ fetch: "run", read: "wait" });
    setRunning(true);
    let at: StepKey = "fetch";
    try {
      let s: string;
      let caption = "";
      if (file) {
        s = URL.createObjectURL(file);
      } else {
        const r = await postJson<{ proxyUrl: string; caption: string }>("/api/shortform/source", { url });
        // 통째로 받아 두기 — 그래야 원하는 시점으로 넘겨 가며 장면을 볼 수 있고, 미리보기·저장 때 다시 안 받음
        const res = await fetch(r.proxyUrl);
        if (!res.ok) throw new Error("원본 영상을 받지 못했어요. 잠시 뒤 다시 눌러 주세요.");
        s = URL.createObjectURL(await res.blob());
        caption = r.caption;
      }
      const v = await loadVideo(s);
      if (v.duration > 90) throw new Error("90초가 넘는 영상은 못 만들어요. 짧은 릴스로 시도해 주세요.");
      const { boxes, frames } = await analyzeVideo(v);
      set("fetch", "done");

      at = "read";
      set("read", "run");
      const p = await postJson<Plan>("/api/shortform/plan", {
        frames: frames.map((f) => ({ t: f.t, dataUrl: f.small })),
        caption,
        keyword: keyword.trim(),
        duration: v.duration,
        slots: boxes.filter((b) => b.kind === "subtitle").map((b) => ({ start: b.start, end: b.end, y: b.y + b.h / 2 })),
      });
      setPlan({ ...p, boxes, duration: v.duration });
      setSrc(s);
      set("read", "done");
    } catch (e) {
      set(at, "fail");
      setError((e as Error).message);
      if (/직접 올리기/.test((e as Error).message)) setFileOpen(true);
    } finally {
      setRunning(false);
    }
  };

  const overlay: Overlay | null = plan ? { hook: plan.hook, subtitles: plan.subtitles, cta: plan.cta, ad, boxes: plan.boxes } : null;

  const exportVideo = async () => {
    if (!overlay || !src) return;
    setError(null);
    setExporting(0);
    try {
      const { blob, ext } = await renderWithOverlay(src, overlay, setExporting);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `shortform_${new Date().toISOString().slice(0, 10)}.${ext}`;
      a.click();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(null);
    }
  };

  if (show === null) return <div className="loading"><div className="spinner" /></div>;
  if (!show) {
    return (
      <div className="card">
        <h1>숏폼 영상</h1>
        <p className="lead" style={{ margin: 0 }}>아직 열리지 않은 기능이에요.</p>
      </div>
    );
  }

  const canStart = !running && keyword.trim() && (file || url.trim());

  return (
    <div className="sf">
      <div className="card">
        <h1>숏폼 영상 만들기</h1>
        <p className="lead">쇼핑 릴스 링크를 넣으면 원본 자막·워터마크를 가리고, 한국어 자막을 새로 각색해서 얹어 드려요.</p>
        <div className="sf-inputs">
          <label className="sf-field">
            <span>릴스 링크</span>
            <input
              type="url"
              placeholder="https://www.instagram.com/reel/..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && canStart && start()}
              disabled={running || !!file}
            />
          </label>
          <label className="sf-field sf-kw">
            <span>댓글 키워드</span>
            <input
              placeholder="예: 나도"
              value={keyword}
              maxLength={20}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && canStart && start()}
              disabled={running}
            />
          </label>
        </div>
        <details className="sf-file" open={fileOpen || undefined}>
          <summary>링크가 안 되면 · 영상 파일 직접 올리기</summary>
          <input type="file" accept="video/mp4,video/quicktime" onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={running} />
          {file && <button className="btn btn-secondary btn-sm" onClick={() => setFile(null)}>파일 빼기</button>}
        </details>
        <label className="sf-check">
          <input type="checkbox" checked={ad} onChange={(e) => setAd(e.target.checked)} /> 영상에 [광고] 표시 넣기
        </label>
        <button className="btn btn-primary btn-huge" disabled={!canStart} onClick={start}>
          {running ? "만드는 중…" : "만들기 시작"}
        </button>
      </div>

      {steps.fetch !== "wait" && !plan && (
        <div className="card">
          <ol className="sf-steps">
            {STEPS.map((s) => (
              <li key={s.k} className={`sf-step ${steps[s.k]}`}>
                <span className="sf-dot">{steps[s.k] === "done" ? "✓" : steps[s.k] === "fail" ? "!" : steps[s.k] === "run" ? "…" : ""}</span>
                {s.label}
              </li>
            ))}
          </ol>
          {error && <div className="sf-error">{error}</div>}
        </div>
      )}

      {plan && src && overlay && (
        <div className="card">
          <h2>미리보기</h2>
          <p className="sf-help">원본 자막 자리에는 새 자막을 배경 상자로 덮어 얹었어요. 덜 지워진 글자가 보이면 영상 위를 <b>드래그</b>해서 지울 곳을 추가하세요.</p>
          <Preview src={src} overlay={overlay} onAddBox={(b) => setPlan({ ...plan, boxes: [...plan.boxes, { ...b, start: 0, end: plan.duration + 1 }] })} />
          <div className="sf-boxes">
            {plan.boxes.map((b, i) => (
              <span key={i} className="sf-chip">
                {i + 1}. {KIND[b.kind ?? ""] ?? "가림"}{b.kind === "subtitle" ? ` ${b.start.toFixed(1)}~${b.end.toFixed(1)}초` : ""}
                <button aria-label="빼기" onClick={() => setPlan({ ...plan, boxes: plan.boxes.filter((_, j) => j !== i) })}>×</button>
              </span>
            ))}
            {!plan.boxes.length && <span className="sf-help">원본 글자를 못 찾았어요 — 영상 위를 드래그해서 지울 곳을 지정하세요</span>}
          </div>
          {error && <div className="sf-error">{error}</div>}
          <div className="sf-actions">
            <button className="btn btn-primary btn-huge" disabled={exporting != null} onClick={exportVideo}>
              {exporting != null ? `영상 저장하는 중… ${Math.round(exporting * 100)}% (영상 길이만큼 걸려요)` : "영상 저장"}
            </button>
          </div>

          <h2>자막 · 캡션</h2>
          <SubEditor plan={plan} onChange={setPlan} />
          <div className="sf-caption">
            <div className="sf-caption-head">
              <b>캡션</b>
              <button
                className="btn btn-secondary btn-sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(plan.caption);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? "복사됨" : "복사"}
              </button>
            </div>
            <textarea rows={6} value={plan.caption} onChange={(e) => setPlan({ ...plan, caption: e.target.value })} />
          </div>
        </div>
      )}
    </div>
  );
}

/** 자막 고치기 — 제목 2줄 + 장면 자막(시간·글) */
function SubEditor({ plan, onChange }: { plan: Plan; onChange: (p: Plan) => void }) {
  const setSub = (i: number, patch: Partial<Sub>) => onChange({ ...plan, subtitles: plan.subtitles.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <div className="sf-subs">
      <label className="sf-field">
        <span>상단 제목 (2줄)</span>
        {[0, 1].map((i) => (
          <input
            key={i}
            value={plan.hook[i] ?? ""}
            onChange={(e) => {
              const hook = [plan.hook[0] ?? "", plan.hook[1] ?? ""];
              hook[i] = e.target.value;
              onChange({ ...plan, hook: hook[1] ? hook : [hook[0]] });
            }}
          />
        ))}
      </label>
      <div className="sf-field">
        <span>장면 자막 (시작초 · 끝초 · 글)</span>
        {plan.subtitles.map((s, i) => (
          <div key={i} className="sf-sub">
            <input type="number" step="0.1" value={s.start} onChange={(e) => setSub(i, { start: Number(e.target.value) })} aria-label="시작(초)" />
            <input type="number" step="0.1" value={s.end} onChange={(e) => setSub(i, { end: Number(e.target.value) })} aria-label="끝(초)" />
            <input value={s.text} onChange={(e) => setSub(i, { text: e.target.value })} />
            <button className="btn btn-secondary btn-sm" onClick={() => onChange({ ...plan, subtitles: plan.subtitles.filter((_, j) => j !== i) })}>빼기</button>
          </div>
        ))}
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => {
            const last = plan.subtitles[plan.subtitles.length - 1];
            const st = last ? last.end : 0;
            onChange({ ...plan, subtitles: [...plan.subtitles, { start: st, end: st + 2, text: "" }] });
          }}
        >
          자막 추가
        </button>
      </div>
      <div className="sf-field">
        <span>마지막 댓글 안내 (자동)</span>
        <div className="sf-cta">{plan.cta}</div>
      </div>
    </div>
  );
}

/** 미리보기 — 원본 영상 위에 가림·새 자막을 실시간으로 그린다. 드래그하면 가릴 곳 추가 */
function Preview({ src, overlay, onAddBox }: { src: string; overlay: Overlay; onAddBox: (b: Omit<Box, "start" | "end">) => void }) {
  const vref = useRef<HTMLVideoElement>(null);
  const cref = useRef<HTMLCanvasElement>(null);
  const oref = useRef(overlay);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const drag = useRef<{ x: number; y: number; x2: number; y2: number } | null>(null);

  useEffect(() => {
    oref.current = overlay;
  }, [overlay]);

  useEffect(() => {
    const layer = makeLayer();
    let raf = 0;
    const tick = () => {
      const v = vref.current;
      const c = cref.current;
      if (v && c && v.readyState >= 2) {
        const ctx = c.getContext("2d")!;
        drawComposite(ctx, layer, v, oref.current);
        const d = drag.current;
        if (d) {
          ctx.strokeStyle = "#D6FF3A";
          ctx.lineWidth = 6;
          ctx.setLineDash([18, 12]);
          ctx.strokeRect(Math.min(d.x, d.x2) * W, Math.min(d.y, d.y2) * H, Math.abs(d.x2 - d.x) * W, Math.abs(d.y2 - d.y) * H);
          ctx.setLineDash([]);
        }
        setT(v.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  /** 캔버스 좌표(0~1) → 영상 좌표(0~1) — 영상이 화면을 꽉 채우며 잘린 만큼 보정 */
  const toVideo = (cx: number, cy: number) => {
    const v = vref.current!;
    const sc = Math.max(W / v.videoWidth, H / v.videoHeight);
    const vw = v.videoWidth * sc;
    const vh = v.videoHeight * sc;
    return { x: (cx * W - (W - vw) / 2) / vw, y: (cy * H - (H - vh) / 2) / vh, sx: W / vw, sy: H / vh };
  };
  const pos = (e: React.PointerEvent) => {
    const r = cref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const toggle = () => {
    const v = vref.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };

  return (
    <div className="sf-preview-wrap">
      <div className="sf-preview">
        <video
          ref={vref}
          src={src}
          playsInline
          loop
          preload="auto"
          crossOrigin="anonymous"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
        />
        <canvas
          ref={cref}
          width={W}
          height={H}
          onPointerDown={(e) => {
            const p = pos(e);
            drag.current = { x: p.x, y: p.y, x2: p.x, y2: p.y };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            const p = pos(e);
            drag.current = { ...drag.current, x2: p.x, y2: p.y };
          }}
          onPointerUp={() => {
            const d = drag.current;
            drag.current = null;
            if (!d) return;
            if (Math.abs(d.x2 - d.x) < 0.03 && Math.abs(d.y2 - d.y) < 0.015) return toggle(); // 그냥 누르면 재생/멈춤
            const a = toVideo(Math.min(d.x, d.x2), Math.min(d.y, d.y2));
            onAddBox({ x: a.x, y: a.y, w: Math.abs(d.x2 - d.x) * a.sx, h: Math.abs(d.y2 - d.y) * a.sy, kind: "manual" });
          }}
        />
      </div>
      <div className="sf-controls">
        <button className="btn btn-secondary btn-sm" onClick={toggle}>{playing ? "멈춤" : "재생"}</button>
        <input
          type="range"
          min={0}
          max={dur || 1}
          step={0.05}
          value={t}
          onChange={(e) => {
            if (vref.current) vref.current.currentTime = Number(e.target.value);
          }}
        />
        <span className="sf-time">{t.toFixed(1)} / {dur.toFixed(1)}초</span>
      </div>
    </div>
  );
}
