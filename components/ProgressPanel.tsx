"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 만드는 중 화면 — 지금 몇 단계인지, 몇 % 됐는지 실시간으로 보여 준다.
 * 글 쓰기와 사진 만들기는 동시에 돌아가므로 '진행 중' 단계가 둘일 수 있다.
 * (사진 몇 장 같은 내부 숫자는 보여 주지 않는다 — %로만)
 */

export type StageKey = "fetch" | "write" | "photo" | "design" | "finish";
export type StageStatus = "wait" | "run" | "done" | "skip";
type Stage = { status: StageStatus; startedAt?: number; frac?: number };
type Stages = Record<StageKey, Stage>;

const META: Record<StageKey, { label: string; doing: string; title: string; weight: number; expect: number }> = {
  fetch: { label: "게시물 가져오기", doing: "인스타그램에서 사진과 글을 가져오는 중", title: "게시물을 가져오고 있어요", weight: 10, expect: 6 },
  write: { label: "새 글 쓰기", doing: "원본을 읽고 새 말투로 다시 쓰는 중", title: "새 글을 쓰고 있어요", weight: 30, expect: 25 },
  photo: { label: "새 사진 만들기", doing: "원본 색감은 살리고 구도를 새로 잡는 중", title: "새 사진을 만들고 있어요", weight: 40, expect: 70 },
  design: { label: "디자인 입히기", doing: "고른 템플릿에 글을 자리 잡는 중", title: "디자인을 입히고 있어요", weight: 12, expect: 20 },
  finish: { label: "마무리", doing: "편집 화면을 준비하는 중", title: "거의 다 됐어요", weight: 8, expect: 2 },
};
const ORDER: StageKey[] = ["fetch", "write", "photo", "design", "finish"];

const fresh = (): Stages => ({ fetch: { status: "wait" }, write: { status: "wait" }, photo: { status: "wait" }, design: { status: "wait" }, finish: { status: "wait" } });

/** 단계 하나가 얼마나 됐는지 (0~1). 진짜 진행률을 알면 그걸, 모르면 걸린 시간으로 천천히 채운다 */
function stageFrac(key: StageKey, s: Stage, now: number) {
  if (s.status === "done") return 1;
  if (s.status !== "run") return 0;
  const t = (now - (s.startedAt ?? now)) / 1000;
  const byTime = 0.9 * (1 - Math.exp(-t / META[key].expect));
  return Math.min(0.97, Math.max(byTime, (s.frac ?? 0) * 0.97));
}

export function useProgress() {
  const [stages, setStages] = useState<Stages>(fresh);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const shown = useRef(0);

  const begin = useCallback((plan: Partial<Record<StageKey, StageStatus>>) => {
    const t = Date.now();
    const s = fresh();
    for (const k of ORDER) if (plan[k]) s[k] = { status: plan[k]!, startedAt: plan[k] === "run" ? t : undefined };
    shown.current = 0;
    setStartedAt(t);
    setStages(s);
  }, []);

  const set = useCallback((key: StageKey, status: StageStatus, frac?: number) => {
    setStages((prev) => {
      const cur = prev[key];
      const next: Stage = {
        status,
        startedAt: status === "run" ? (cur.status === "run" ? cur.startedAt : Date.now()) : cur.startedAt,
        frac: frac ?? cur.frac,
      };
      return { ...prev, [key]: next };
    });
  }, []);

  const tick = (key: StageKey, frac: number) => set(key, "run", frac);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const live = ORDER.filter((k) => stages[k].status !== "skip");
  const total = live.reduce((a, k) => a + META[k].weight, 0) || 1;
  const raw = live.reduce((a, k) => a + META[k].weight * stageFrac(k, stages[k], now), 0) / total;
  // 단계 구성이 바뀌어도 숫자가 뒤로 가지 않게
  shown.current = Math.max(shown.current, Math.min(99, Math.floor(raw * 100)));

  return { stages, begin, set, tick, percent: shown.current, elapsed: Math.max(0, Math.floor((now - startedAt) / 1000)), now };
}

type Props = ReturnType<typeof useProgress>;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function ProgressPanel({ stages, percent, elapsed, now }: Props) {
  const live = ORDER.filter((k) => stages[k].status !== "skip");
  const running = live.filter((k) => stages[k].status === "run");
  const idx = Math.max(0, live.indexOf(running[0] ?? live.find((k) => stages[k].status === "wait") ?? live[live.length - 1]));
  const title =
    running.includes("write") && running.includes("photo")
      ? "새 글과 새 사진을 동시에 만들고 있어요"
      : META[running[0] ?? live[idx]].title;

  return (
    <div className="prog" aria-live="polite">
      <div className="prog-top">
        <p className="prog-step">
          <b>{idx + 1}단계</b> {META[live[idx]].label} · {running.length ? "진행 중" : "준비 중"}
        </p>
        <div className="prog-segs">
          {live.map((k) => (
            <span key={k} className={`prog-seg is-${stages[k].status}`}>
              <i style={{ width: `${Math.round(stageFrac(k, stages[k], now) * 100)}%` }} />
            </span>
          ))}
        </div>
      </div>

      <div className="prog-grid">
        <section className="prog-main">
          <div className="prog-head">
            <span className="prog-ring" />
            <div>
              <h2>{title}</h2>
              <p>화면을 닫지 말고 잠시만 기다려 주세요.</p>
            </div>
          </div>

          <div className="prog-pct">
            <strong>{percent}<small>%</small></strong>
            <span>{mmss(elapsed)} 지남</span>
          </div>
          <div className="prog-bar"><i style={{ width: `${percent}%` }} /></div>

          <ul className="prog-tasks">
            {live.filter((k) => stages[k].status !== "done").slice(0, 3).map((k) => (
              <li key={k} className={`is-${stages[k].status}`}>
                <span className="prog-dot" />
                <div>
                  <b>{META[k].label}</b>
                  <small>{stages[k].status === "run" ? META[k].doing : "기다리는 중"}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <aside className="prog-side">
          <h3>진행 단계</h3>
          <ol>
            {live.map((k, i) => {
              const st = stages[k].status;
              return (
                <li key={k} className={`is-${st}`}>
                  <span className="prog-badge">{st === "done" ? "✓" : i + 1}</span>
                  <div>
                    <b>{META[k].label}</b>
                    {st === "run" && <small>진행 중 · {Math.round(stageFrac(k, stages[k], now) * 100)}%</small>}
                    {st === "done" && <small>완료</small>}
                  </div>
                </li>
              );
            })}
          </ol>
        </aside>
      </div>
    </div>
  );
}
