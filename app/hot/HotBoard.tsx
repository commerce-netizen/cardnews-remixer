"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { HotData, HotPeriod, HotPost, HotSort } from "@/lib/hot";
import { CATEGORIES, categorize, type HotCategory } from "@/lib/hot-category";

const HIDDEN_KEY = "hot.hiddenCategories.v1";

const PERIODS: { key: HotPeriod; label: string; hint: string }[] = [
  { key: "day", label: "일일", hint: "모든 게시물을 최근 하루 동안 늘어난 반응 순으로" },
  { key: "week", label: "주간", hint: "모든 게시물을 최근 7일 동안 늘어난 반응 순으로" },
  { key: "month", label: "월간", hint: "모든 게시물을 최근 30일 동안 늘어난 반응 순으로" },
  { key: "all", label: "역대", hint: "모든 게시물을 지금까지 쌓인 반응 순으로" },
];
const SORTS: { key: HotSort; label: string }[] = [
  { key: "likes", label: "❤️ 좋아요 많은 순" },
  { key: "comments", label: "💬 댓글 많은 순" },
];
const SHOW = 300;
const PERIOD_WORD: Record<HotPeriod, string> = { day: "오늘", week: "이번 주", month: "이번 달", all: "누적" };

const fmt = (n: number) =>
  n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}만` : n.toLocaleString("ko-KR");

function ago(iso: string, now: number) {
  const h = Math.floor((now - Date.parse(iso)) / 3_600_000);
  if (h < 1) return "방금 전";
  if (h < 24) return `${h}시간 전`;
  const d = Math.floor(h / 24);
  if (d < 31) return `${d}일 전`;
  const dt = new Date(iso);
  return `${dt.getFullYear()}.${dt.getMonth() + 1}.${dt.getDate()}`;
}

const score = (p: HotPost, period: HotPeriod, key: HotSort) => p.gain?.[period]?.[key] ?? p[key];

export default function HotBoard() {
  const router = useRouter();
  const [data, setData] = useState<HotData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<HotPeriod>("day");
  const [sort, setSort] = useState<HotSort>("likes");
  const [account, setAccount] = useState<string>("all");
  // 카테고리 필터: 끈 카테고리만 기억한다 (처음엔 전부 켜짐). 다음에 열어도 그대로
  const [hidden, setHidden] = useState<HotCategory[]>([]);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
      if (Array.isArray(v)) setHidden(v.filter((k) => CATEGORIES.some((c) => c.key === k)));
    } catch {}
  }, []);
  const saveHidden = (next: HotCategory[]) => {
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {}
  };
  const toggleCat = (k: HotCategory) => saveHidden(hidden.includes(k) ? hidden.filter((h) => h !== k) : [...hidden, k]);
  const onlyCat = (k: HotCategory) => saveHidden(CATEGORIES.map((c) => c.key).filter((c) => c !== k));

  useEffect(() => {
    fetch("/api/hot")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        setData(j as HotData);
      })
      .catch((e) => setError((e as Error).message || "인기 게시물을 불러오지 못했어요."));
  }, []);

  // 게시물마다 카테고리 (캡션으로 판단)
  const catOf = useMemo(() => {
    const m = new Map<string, HotCategory>();
    if (data) for (const p of Object.values(data.posts)) m.set(p.code, categorize(p.caption));
    return m;
  }, [data]);

  // 기간·계정까지 고른 게시물 (카테고리 필터 전) — 카테고리별 개수 표시에 씀
  const pool: HotPost[] = useMemo(() => {
    if (!data) return [];
    return (data.lists[period]?.[sort] ?? [])
      .map((c) => data.posts[c])
      .filter((p): p is HotPost => !!p && !!p.thumb && (account === "all" || p.account === account));
  }, [data, period, sort, account]);

  const counts = useMemo(() => {
    const m = new Map<HotCategory, number>();
    for (const p of pool) {
      const k = catOf.get(p.code) ?? "etc";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [pool, catOf]);

  const list: HotPost[] = useMemo(
    () =>
      pool
        .filter((p) => !hidden.includes(catOf.get(p.code) ?? "etc"))
        .sort((a, b) => score(b, period, sort) - score(a, period, sort) || b[sort] - a[sort])
        .slice(0, SHOW),
    [pool, hidden, catOf, period, sort],
  );

  const now = data ? Date.parse(data.updatedAt) : Date.now();
  const remix = (p: HotPost) => {
    router.push(`/?url=${encodeURIComponent(`https://www.instagram.com/p/${p.code}/`)}`);
  };

  return (
    <>
      <h1>인기 게시물</h1>
      <p className="lead">
        상위 게시물을 매일 모아서, 반응 좋은 순서로 보여 드려요.
        {data && (
          <>
            <br />
            <span className="small">마지막 업데이트: {new Date(data.updatedAt).toLocaleString("ko-KR", { dateStyle: "long", timeStyle: "short" })}</span>
          </>
        )}
      </p>

      <div className="hot-controls">
        <div className="seg hot-periods" role="tablist" aria-label="기간">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              role="tab"
              aria-selected={period === p.key}
              className={period === p.key ? "on" : ""}
              onClick={() => setPeriod(p.key)}
              title={p.hint}
            >
              {p.label} 핫게시물
            </button>
          ))}
        </div>
        <div className="hot-filters">
          <div className="seg" aria-label="정렬">
            {SORTS.map((s) => (
              <button key={s.key} className={sort === s.key ? "on" : ""} onClick={() => setSort(s.key)}>
                {s.label}
              </button>
            ))}
          </div>
          <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="계정 고르기">
            <option value="all">모든 계정</option>
            {data?.accounts.map((a) => (
              <option key={a.name} value={a.name}>
                @{a.name}
                {a.followers ? ` (팔로워 ${fmt(a.followers)})` : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="hot-cats" role="group" aria-label="카테고리 필터">
          <span className="hot-cats-label">카테고리</span>
          {CATEGORIES.filter((c) => (counts.get(c.key) ?? 0) > 0 || !hidden.includes(c.key)).map((c) => {
            const on = !hidden.includes(c.key);
            return (
              <button
                key={c.key}
                type="button"
                className={`hot-cat${on ? " on" : ""}`}
                aria-pressed={on}
                onClick={() => toggleCat(c.key)}
                onDoubleClick={() => onlyCat(c.key)}
                title={on ? "누르면 이 카테고리를 숨겨요 (두 번 누르면 이것만 보기)" : "누르면 다시 보여요"}
              >
                {c.label} <small>{counts.get(c.key) ?? 0}</small>
              </button>
            );
          })}
          {hidden.length > 0 && (
            <button type="button" className="hot-cat-reset" onClick={() => saveHidden([])}>
              전체 보기
            </button>
          )}
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          {PERIODS.find((p) => p.key === period)?.hint} 보여 드려요. 사진 게시물은 인스타가 조회수를 공개하지 않아서 좋아요·댓글로 순위를 매겨요.
        </p>
      </div>

      {error && <div className="notice notice-error">{error}</div>}
      {!data && !error && (
        <div className="hot-empty">
          <div className="spinner" />
          <p>불러오는 중이에요…</p>
        </div>
      )}
      {data && list.length === 0 && (
        <div className="hot-empty">
          {pool.length > 0 ? (
            <p>
              켜 둔 카테고리에 맞는 게시물이 없어요.{" "}
              <button type="button" className="hot-cat-reset" onClick={() => saveHidden([])}>
                전체 보기
              </button>
            </p>
          ) : (
            <p>아직 모은 게시물이 없어요. 내일 아침 6시 수집 후 다시 열어 주세요.</p>
          )}
        </div>
      )}

      <div className="hot-grid">
        {list.map((p, i) => (
          <article className="hot-card" key={p.code}>
            <div className="hot-thumb">
              {p.thumb ? (
                <img src={`/api/hot/thumb/${p.code}`} alt={(p.caption || "").slice(0, 40)} loading="lazy" />
              ) : (
                <div className="hot-noimg">사진 없음</div>
              )}
              <span className="hot-rank">{i + 1}</span>
              {p.slides > 1 && <span className="hot-slides">▦ {p.slides}장</span>}
              <div className="hot-actions">
                <a
                  className="btn btn-secondary"
                  href={`https://www.instagram.com/p/${p.code}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  게시물 보기 ↗
                </a>
                <button className="btn btn-primary" onClick={() => remix(p)}>
                  각색하기 ▶
                </button>
              </div>
            </div>
            <div className="hot-meta">
              {period !== "all" && (
                <div className="hot-gain">
                  {PERIOD_WORD[period]} {sort === "likes" ? "❤️" : "💬"} +{fmt(score(p, period, sort))}
                </div>
              )}
              <div className="hot-stats">
                <b className={period === "all" && sort === "likes" ? "hl" : ""}>❤️ {fmt(p.likes)}</b>
                <b className={period === "all" && sort === "comments" ? "hl" : ""}>💬 {fmt(p.comments)}</b>
              </div>
              <div className="hot-who">
                @{p.account} · {ago(p.date, now)}
              </div>
              <p className="hot-cap">{p.caption || ""}</p>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
