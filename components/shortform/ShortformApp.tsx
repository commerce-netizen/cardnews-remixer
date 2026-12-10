"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { genjutsuPrompt } from "@/lib/shortform/prompts";
import {
  H,
  W,
  captureFrames,
  drawOverlay,
  loadVideo,
  poll,
  postJson,
  renderWithOverlay,
  type Frame,
  type Overlay,
  type Sub,
} from "@/lib/shortform/client";

type Plan = {
  hook: string[];
  subtitles: Sub[];
  keyFrames: { index: number; change: string }[];
  people: string;
  product: string;
  caption: string;
  cta: string;
};
type Key = { index: number; change: string; before: string; id?: string; after?: string; url?: string; status: "run" | "done" | "fail"; error?: string };
type StepKey = "fetch" | "read" | "photo" | "video";
type StepState = "wait" | "run" | "done" | "fail";

const STEPS: { k: StepKey; label: string }[] = [
  { k: "fetch", label: "원본 영상 가져오기" },
  { k: "read", label: "자막·캡션 각색하기" },
  { k: "photo", label: "한국 사람·배경으로 장면 바꾸기" },
  { k: "video", label: "AI 영상 만들기 (젠주츠)" },
];
const SAVE = "shortform-last-v1";

type Saved = { genId: string; plan: Plan; keyword: string; ad: boolean; at: number };

/** 숏폼 영상 — 릴스 링크 + 댓글 키워드만 넣으면 한국판 AI 영상 + 자막까지 */
export default function ShortformApp() {
  const [keyState, setKeyState] = useState<{ show?: boolean; hasKey?: boolean } | null>(null);
  const [url, setUrl] = useState("");
  const [keyword, setKeyword] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [steps, setSteps] = useState<Record<StepKey, StepState>>({ fetch: "wait", read: "wait", photo: "wait", video: "wait" });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [keys, setKeys] = useState<Key[]>([]);
  const [videoUrl, setVideoUrl] = useState<string | null>(null); // 힉스필드에 올린 원본
  const [usd, setUsd] = useState<number | null>(null);
  const [genId, setGenId] = useState<string | null>(null);
  const [genStatus, setGenStatus] = useState<string>("");
  const [done, setDone] = useState(false);
  const [ad, setAd] = useState(true);
  const [exporting, setExporting] = useState<number | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [copied, setCopied] = useState(false);
  const frames = useRef<Frame[]>([]);
  const duration = useRef(10);

  useEffect(() => {
    fetch("/api/shortform/key")
      .then((r) => r.json())
      .then(setKeyState)
      .catch(() => setKeyState({ show: false }));
    try {
      const s = JSON.parse(localStorage.getItem(SAVE) ?? "null") as Saved | null;
      if (s && Date.now() - s.at < 6 * 86_400_000) setSaved(s);
    } catch {}
  }, []);

  const set = (k: StepKey, v: StepState) => setSteps((s) => ({ ...s, [k]: v }));

  const start = async () => {
    setError(null);
    setPlan(null);
    setKeys([]);
    setUsd(null);
    setGenId(null);
    setDone(false);
    setVideoUrl(null);
    setSteps({ fetch: "run", read: "wait", photo: "wait", video: "wait" });
    setRunning(true);
    let at: StepKey = "fetch";
    try {
      // 1) 원본 영상
      let src: string;
      let caption = "";
      let cdnUrl = "";
      if (file) {
        src = URL.createObjectURL(file);
      } else {
        const r = await postJson<{ proxyUrl: string; videoUrl: string; caption: string }>("/api/shortform/source", { url });
        src = r.proxyUrl;
        caption = r.caption;
        cdnUrl = r.videoUrl;
      }
      const v = await loadVideo(src);
      if (v.duration > 90) throw new Error("90초가 넘는 영상은 못 만들어요. 짧은 릴스로 시도해 주세요.");
      if (v.duration < 4) throw new Error("4초보다 짧은 영상은 AI 영상으로 못 바꿔요.");
      // 젠주츠는 앞 30초만 쓴다 → 자막·장면도 앞 30초 기준
      const dur = Math.min(v.duration, 30);
      duration.current = dur;
      frames.current = await captureFrames(v, 8, dur);
      // 원본 영상을 힉스필드에 올리기 (다른 단계와 동시에)
      const upload = file ? uploadFile(file) : postJson<{ videoUrl: string }>("/api/shortform/prepare-video", { cdnUrl }).then((r) => r.videoUrl);
      upload.catch(() => {});
      set("fetch", "done");

      // 2) 자막·캡션 각색
      at = "read";
      set("read", "run");
      const p = await postJson<Plan>("/api/shortform/plan", {
        frames: frames.current.map((f) => ({ t: f.t, dataUrl: f.small })),
        caption,
        keyword: keyword.trim(),
        duration: dur,
      });
      setPlan(p);
      set("read", "done");

      // 3) 기준 장면 바꾸기
      at = "photo";
      set("photo", "run");
      const ks: Key[] = p.keyFrames.map((k) => ({ ...k, before: frames.current[k.index].big, status: "run" }));
      setKeys(ks);
      await editKeys(p, ks);
      set("photo", "done");

      // 4) 원본 업로드 끝나면 예상 비용
      at = "video";
      const vu = await upload;
      setVideoUrl(vu);
    } catch (e) {
      set(at, "fail");
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  /** 장면 편집 맡기고 기다리기 (여러 장 동시에) */
  const editKeys = async (p: Plan, ks: Key[]) => {
    const { ids } = await postJson<{ ids: string[] }>("/api/shortform/keyframes", {
      people: p.people,
      product: p.product,
      items: ks.map((k) => ({ dataUrl: k.before, change: k.change })),
    });
    const results = await Promise.allSettled(ids.map((id) => poll(id, { every: 3000, maxMs: 6 * 60_000 })));
    const next = ks.map((k, i): Key => {
      const r = results[i];
      return r.status === "fulfilled"
        ? { ...k, id: ids[i], url: r.value.url, after: r.value.url.startsWith("mock://") ? k.before : r.value.url, status: "done" }
        : { ...k, id: ids[i], status: "fail", error: (r.reason as Error).message };
    });
    setKeys(next);
    if (next.every((k) => k.status === "fail")) throw new Error(next[0].error || "장면을 바꾸지 못했어요.");
  };

  const redoKey = async (i: number) => {
    if (!plan) return;
    const k = keys[i];
    setKeys((a) => a.map((x, j) => (j === i ? { ...x, status: "run", error: undefined } : x)));
    try {
      const { ids } = await postJson<{ ids: string[] }>("/api/shortform/keyframes", {
        people: plan.people,
        product: plan.product,
        items: [{ dataUrl: k.before, change: k.change }],
      });
      const r = await poll(ids[0], { every: 3000, maxMs: 6 * 60_000 });
      setKeys((a) => a.map((x, j) => (j === i ? { ...x, id: ids[0], url: r.url, after: r.url.startsWith("mock://") ? x.before : r.url, status: "done" } : x)));
    } catch (e) {
      setKeys((a) => a.map((x, j) => (j === i ? { ...x, status: "fail", error: (e as Error).message } : x)));
    }
  };

  /** 영상 파일 직접 올리기 — 브라우저가 힉스필드 저장소로 바로 */
  async function uploadFile(f: File): Promise<string> {
    const p = await postJson<{ mock?: boolean; upload_url: string; public_url: string; upload_headers?: Record<string, string> }>("/api/shortform/upload-url", {});
    if (p.mock) return "mock://file";
    const res = await fetch(p.upload_url, { method: "PUT", headers: p.upload_headers ?? { "Content-Type": "video/mp4" }, body: f });
    if (!res.ok) throw new Error("영상 파일을 올리지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    return p.public_url;
  }

  const imageUrls = keys.filter((k) => k.status === "done" && k.url).map((k) => k.url!);

  // 예상 비용
  useEffect(() => {
    if (!videoUrl || !plan || !imageUrls.length || genId) return;
    let alive = true;
    postJson<{ usd: number | null }>("/api/shortform/genjutsu", { videoUrl, imageUrls, prompt: genjutsuPrompt(plan), estimateOnly: true })
      .then((r) => alive && setUsd(r.usd))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl, plan, imageUrls.join("|"), genId]);

  const makeVideo = async () => {
    if (!plan || !videoUrl) return;
    setError(null);
    set("video", "run");
    setRunning(true);
    try {
      const { id } = await postJson<{ id: string }>("/api/shortform/genjutsu", { videoUrl, imageUrls, prompt: genjutsuPrompt(plan) });
      setGenId(id);
      const s: Saved = { genId: id, plan, keyword, ad, at: Date.now() };
      localStorage.setItem(SAVE, JSON.stringify(s));
      await waitVideo(id);
    } catch (e) {
      set("video", "fail");
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const waitVideo = async (id: string) => {
    await poll(id, { every: 6000, maxMs: 25 * 60_000, onTick: setGenStatus });
    set("video", "done");
    setDone(true);
  };

  const resume = async () => {
    if (!saved) return;
    setPlan(saved.plan);
    setKeyword(saved.keyword);
    setAd(saved.ad);
    setGenId(saved.genId);
    setSteps({ fetch: "done", read: "done", photo: "done", video: "run" });
    setSaved(null);
    setRunning(true);
    setError(null);
    try {
      const res = await fetch(`/api/shortform/status?id=${encodeURIComponent(saved.genId)}`);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "진행 상태를 확인하지 못했어요.");
      await waitVideo(saved.genId);
    } catch (e) {
      set("video", "fail");
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const overlay: Overlay | null = plan ? { hook: plan.hook, subtitles: plan.subtitles, cta: plan.cta, ad } : null;
  const fileSrc = genId ? `/api/shortform/file?id=${encodeURIComponent(genId)}` : null;

  const exportVideo = async () => {
    if (!overlay || !fileSrc) return;
    setError(null);
    setExporting(0);
    try {
      const { blob, ext } = await renderWithOverlay(fileSrc, overlay, setExporting);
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

  if (!keyState) return <div className="loading"><div className="spinner" /></div>;
  if (!keyState.show) {
    return (
      <div className="card">
        <h1>숏폼 영상</h1>
        <p className="lead" style={{ margin: 0 }}>아직 열리지 않은 기능이에요.</p>
      </div>
    );
  }

  const canStart = !running && keyword.trim() && (file || url.trim());
  const started = steps.fetch !== "wait";

  return (
    <div className="sf">
      <div className="card">
        <h1>숏폼 영상 만들기</h1>
        <p className="lead">해외 쇼핑 릴스 링크를 넣으면, 사람·배경을 한국으로 바꾼 AI 영상과 한국어 자막을 만들어 드려요.</p>
        {!keyState.hasKey && (
          <div className="sf-warn">
            힉스필드 API 키가 필요해요. <Link href="/mypage">마이페이지</Link>에서 먼저 넣어 주세요.
          </div>
        )}
        {saved && !started && (
          <div className="sf-resume">
            만들던 영상이 있어요.{" "}
            <button className="btn btn-secondary btn-sm" onClick={resume}>이어서 보기</button>
          </div>
        )}
        <div className="sf-inputs">
          <label className="sf-field">
            <span>릴스 링크</span>
            <input
              type="url"
              placeholder="https://www.instagram.com/reel/..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={running || !!file}
            />
          </label>
          <label className="sf-field sf-kw">
            <span>댓글 키워드</span>
            <input placeholder="예: 나도" value={keyword} maxLength={20} onChange={(e) => setKeyword(e.target.value)} disabled={running} />
          </label>
        </div>
        <details className="sf-file">
          <summary>링크가 안 되면 · 영상 파일 직접 올리기</summary>
          <input type="file" accept="video/mp4" onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={running} />
          {file && <button className="btn btn-secondary btn-sm" onClick={() => setFile(null)}>파일 빼기</button>}
        </details>
        <label className="sf-check">
          <input type="checkbox" checked={ad} onChange={(e) => setAd(e.target.checked)} /> 영상에 [광고] 표시 넣기
        </label>
        <button className="btn btn-primary btn-huge" disabled={!canStart || !keyState.hasKey} onClick={start}>
          {running ? "만드는 중…" : "만들기 시작"}
        </button>
      </div>

      {started && (
        <div className="card">
          <ol className="sf-steps">
            {STEPS.map((s) => (
              <li key={s.k} className={`sf-step ${steps[s.k]}`}>
                <span className="sf-dot">{steps[s.k] === "done" ? "✓" : steps[s.k] === "fail" ? "!" : steps[s.k] === "run" ? "…" : ""}</span>
                {s.label}
                {s.k === "video" && steps.video === "run" && genStatus && (
                  <em> · {genStatus === "queued" ? "차례 기다리는 중" : "만드는 중 (보통 3~10분)"}</em>
                )}
              </li>
            ))}
          </ol>
          {error && <div className="sf-error">{error}</div>}
        </div>
      )}

      {keys.length > 0 && (
        <div className="card">
          <h2>바꾼 장면</h2>
          <p className="sf-help">이 사진의 사람·배경으로 영상 전체가 바뀌어요. 마음에 안 들면 다시 만들기를 눌러요.</p>
          <div className="sf-keys">
            {keys.map((k, i) => (
              <div key={i} className="sf-key">
                <div className="sf-pair">
                  <figure><img src={k.before} alt="원본 장면" /><figcaption>원본</figcaption></figure>
                  <figure>
                    {k.status === "run" ? <div className="sf-ph"><div className="spinner" /></div> : k.after ? <img src={k.after} alt="바꾼 장면" /> : <div className="sf-ph">실패</div>}
                    <figcaption>한국판</figcaption>
                  </figure>
                </div>
                {k.error && <div className="sf-error">{k.error}</div>}
                <button className="btn btn-secondary btn-sm" disabled={k.status === "run" || !!genId} onClick={() => redoKey(i)}>다시 만들기</button>
              </div>
            ))}
          </div>
          {!genId && (
            <button className="btn btn-primary btn-huge" disabled={running || !videoUrl || !imageUrls.length} onClick={makeVideo}>
              {!videoUrl ? "원본 영상 올리는 중…" : `이 장면으로 영상 만들기${usd != null ? ` (약 $${usd.toFixed(2)})` : ""}`}
            </button>
          )}
        </div>
      )}

      {plan && (
        <div className="card">
          <h2>자막 · 캡션</h2>
          <SubEditor plan={plan} onChange={setPlan} />
          {done && fileSrc && overlay && <Preview src={fileSrc} overlay={overlay} />}
          {done && fileSrc && (
            <div className="sf-actions">
              <button className="btn btn-primary btn-huge" disabled={exporting != null} onClick={exportVideo}>
                {exporting != null ? `자막 넣어 저장하는 중… ${Math.round(exporting * 100)}%` : "자막 넣은 영상 저장"}
              </button>
              <a className="btn btn-secondary btn-block" href={fileSrc} download="shortform_clean.mp4">자막 없는 영상만 받기</a>
            </div>
          )}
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
              const hook = [...plan.hook];
              hook[i] = e.target.value;
              onChange({ ...plan, hook: hook.filter((h, j) => h || j === 0) });
            }}
          />
        ))}
      </label>
      <div className="sf-field">
        <span>장면 자막</span>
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

/** 완성 영상 미리보기 — 영상 위에 자막 레이어를 실시간으로 얹는다 */
function Preview({ src, overlay }: { src: string; overlay: Overlay }) {
  const vref = useRef<HTMLVideoElement>(null);
  const cref = useRef<HTMLCanvasElement>(null);
  const oref = useRef(overlay);
  oref.current = overlay;
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = vref.current;
      const c = cref.current;
      if (v && c) drawOverlay(c.getContext("2d")!, oref.current, v.currentTime, v.duration || 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="sf-preview">
      <video ref={vref} src={src} controls playsInline />
      <canvas ref={cref} width={W} height={H} />
    </div>
  );
}
