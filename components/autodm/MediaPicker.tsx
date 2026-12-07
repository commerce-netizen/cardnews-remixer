"use client";

import { useEffect, useState } from "react";
import type { Media } from "@/lib/autodm/types";

/** 내 인스타 게시물 격자에서 고르기 (여러 개 가능) */
export default function MediaPicker({ accountId, value, onChange }: { accountId: string; value: string[]; onChange: (v: string[]) => void }) {
  const [items, setItems] = useState<Media[] | null>(null);
  const [next, setNext] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (after?: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/autodm/media?account=${accountId}${after ? `&after=${after}` : ""}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "게시물을 불러오지 못했어요.");
      setItems((old) => [...(after ? old ?? [] : []), ...data.items]);
      setNext(data.next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  if (error) return <div className="notice notice-error">{error}</div>;
  if (!items) return <div className="adm-media-loading"><div className="spinner" /></div>;
  if (!items.length) return <p className="muted">아직 올린 게시물이 없어요. &apos;다음에 올릴 게시물&apos;을 골라 보세요.</p>;

  return (
    <div>
      <div className="adm-media-grid">
        {items.map((m) => {
          const on = value.includes(m.id);
          return (
            <button key={m.id} type="button" className={`adm-media${on ? " on" : ""}`} onClick={() => toggle(m.id)} aria-pressed={on} title={m.caption ?? ""}>
              {m.thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.thumb} alt="" loading="lazy" />
              ) : (
                <span className="adm-media-noimg">{m.mediaType === "VIDEO" ? "릴스" : "게시물"}</span>
              )}
              {m.mediaType === "VIDEO" && <span className="adm-media-kind">릴스</span>}
              {on && <span className="adm-media-check">✓</span>}
            </button>
          );
        })}
      </div>
      {next && (
        <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 12 }} onClick={() => load(next)} disabled={busy}>
          {busy ? "불러오는 중…" : "게시물 더 보기"}
        </button>
      )}
      <p className="small muted" style={{ margin: "10px 0 0" }}>{value.length ? `${value.length}개 골랐어요` : "게시물을 눌러서 골라 주세요"}</p>
    </div>
  );
}
