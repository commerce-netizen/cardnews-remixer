"use client";

import { useEffect, useRef, useState } from "react";
import Editor from "@/components/Editor";
import ProgressPanel, { useProgress } from "@/components/ProgressPanel";
import Link from "next/link";
import { DIRTY_ATTR } from "@/components/SiteNav";
import { prepareImages, type PreparedImage } from "@/lib/client-images";
import { IMAGE_GEN_ENABLED, makeAiPhoto, preparePeople } from "@/lib/slide-image";
import type { DmContent } from "@/lib/dm";
import { SLIDE_W, newBlock, styleOf } from "@/lib/layout";
import { allTemplates, findTemplate, loadActiveId } from "@/lib/templates";
import { comboSlides } from "@/lib/magazine-client";
import { pool, postAi } from "@/lib/ai-fetch";
import type { ExtractResult, RemixRequest, RemixResult, Slide } from "@/lib/types";


/** 1번 장은 제목 상자, 2번 장부터 본문 상자 (지금 고른 템플릿 모양으로) */
function recipeBlocks(i: number, title: string, body: string) {
  const t = findTemplate(allTemplates(), loadActiveId());
  return i === 0
    ? [newBlock("title", title, styleOf(t.styles.title))]
    : [newBlock("body", body, styleOf(t.styles.body))];
}

type Step = "home" | "manual" | "loading" | "edit";

/** 다시 각색할 때 쓰는 원본 자료 */
type Source = { request: RemixRequest; images: (string | null)[] };

const proxied = (u: string) => `/api/image?url=${encodeURIComponent(u)}`;

const postJson = <T,>(url: string, body: unknown) => postAi<T>(url, body, "문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.");

export default function Home() {
  const [step, setStep] = useState<Step>("home");
  const [url, setUrl] = useState("");
  const prog = useProgress();
  // 주소로 시작했으면 1단계(게시물 가져오기)를 이어서 보여 준다
  const viaUrl = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // 수동 입력
  const [uploads, setUploads] = useState<PreparedImage[]>([]);
  const [slideText, setSlideText] = useState("");
  const [manualCaption, setManualCaption] = useState("");

  // 결과
  const [source, setSource] = useState<Source | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);
  // AI가 각색한 캡션 본문 (CTA·고지 문구는 Editor가 템플릿대로 붙인다)
  const [caption, setCaption] = useState("");
  const [dmContent, setDmContent] = useState<DmContent | null>(null);
  // AI가 원본을 보고 판단: 레시피 카드뉴스인지(→ CTA·고정 댓글·DM), 광고 게시물인지
  const [recipe, setRecipe] = useState(true);
  const [commerce, setCommerce] = useState(true);

  /**
   * 글 각색과 AI 새 사진을 **동시에** 돌린다.
   * 사진 편집은 원본 사진만 있으면 되므로 각색 결과를 기다릴 필요가 없다 —
   * 그래서 전체 시간이 '둘 중 느린 쪽' 하나로 끝난다.
   */
  const runRemix = async (src: Source, back: Step, keepImages?: (string | null)[]) => {
    const withImages = !keepImages;
    setError(null);
    const photos = withImages && IMAGE_GEN_ENABLED ? src.images.filter(Boolean).length : 0;
    const tpl = findTemplate(allTemplates(), loadActiveId());
    // 진행 화면: 게시물 가져오기(주소로 시작했을 때만) → 글·사진 동시에 → 디자인 → 마무리
    const plan = { write: "run", photo: photos ? "run" : "skip", design: tpl.combo ? "wait" : "skip", finish: "wait" } as const;
    if (viaUrl.current) {
      viaUrl.current = false;
      prog.set("fetch", "done");
      for (const [k, v] of Object.entries(plan)) prog.set(k as keyof typeof plan, v);
    } else prog.begin({ fetch: "skip", ...plan });
    setStep("loading");

    let done = 0;
    const failed: number[] = [];
    let photoError = "";
    const makePhoto = (img: string | null, i: number) =>
      makeAiPhoto(img, "", "", SLIDE_W, 1350)
        .catch((e) => {
          failed.push(i + 1);
          photoError ||= (e as Error).message;
          return null; // 실패한 장은 빈 바탕 (원본엔 글씨가 박혀 있어 새 글과 겹치고, 저작권 문제도 있음)
        })
        .then((v) => {
          done += 1;
          // 장 수는 보여 주지 않고 %로만 반영
          if (done >= photos) prog.set("photo", "done");
          else prog.tick("photo", done / photos);
          return v;
        });

    try {
      // 글 각색 → (매거진 템플릿이면) 장마다 양식 칸 채우기. 사진 만들기와 동시에 진행된다
      const textP = postJson<RemixResult>("/api/remix", src.request).then(async (r) => {
        const n = Math.max(r.slides.length, src.images.length);
        const base: Slide[] = Array.from({ length: n }, (_, i) => {
          const title = r.slides[i]?.title?.trim() ?? "";
          const body = r.slides[i]?.body?.trim() ?? "";
          // 디자인 틀: 1번 장은 제목만, 2번 장부터는 본문만 보인다. AI가 칸을 잘못 채워도 글이 사라지지 않게 합친다.
          return {
            image: null,
            sourceImage: src.images[i] ?? null,
            original: r.slides[i]?.original ?? "",
            ratio: 1.25,
            bg: "",
            blocks: recipeBlocks(i, i === 0 ? title || body : title, i === 0 ? body : body || title),
          };
        });
        prog.set("write", "done");
        if (!tpl.combo) return { r, built: base };
        prog.set("design", "run");
        const built = await comboSlides(base, tpl.combo, tpl.watermark.text, (i) => !!src.images[i]);
        prog.set("design", "done");
        return { r, built };
      });
      const [{ r, built }, aiImages] = await Promise.all([
        textP,
        photos
          ? // 사진은 한 번에 3장씩 — 10장을 한꺼번에 보내면 OpenAI 1분당 사진 한도에 걸린다
            // 사람이 나오는 장은 한 사람(기준 인물)으로 통일 — 먼저 어느 장에 사람이 있는지 가린다
            preparePeople(src.images).then(() =>
              pool(src.images, 3, (img, i) => (img ? makePhoto(img, i) : Promise.resolve(null))))
          : Promise.resolve([] as (string | null)[]),
      ]);
      prog.set("finish", "run");

      setSlides(
        built.map((sl, i) => sl.fixedLast ? sl : ({
          ...sl,
          // 결과물엔 AI가 새로 만든 사진만 쓴다. 원본은 'AI 새 사진' 재료로만 보관
          image: keepImages ? (keepImages[i] ?? null) : (aiImages[i] ?? (IMAGE_GEN_ENABLED ? null : (src.images[i] ?? null))),
        })),
      );
      setCaption(r.caption);
      setDmContent(r.dm ?? null);
      setRecipe(r.recipe !== false);
      setCommerce(r.commerce !== false);
      setSource(src);
      setInfo(
        failed.length
          ? `${failed.sort((a, b) => a - b).join("·")}번 장은 AI 사진을 못 만들어서 비워 뒀어요. 그 장의 ✨ AI 새 사진 만들기를 다시 눌러 주세요.${photoError ? `\n(이유: ${photoError})` : ""}`
          : null,
      );
      setStep("edit");
      window.scrollTo(0, 0);
    } catch (e) {
      setError((e as Error).message);
      setStep(back);
    }
  };

  const run = (src: Source, back: Step) => runRemix(src, back);

  /**
   * 로그인을 켰을 때: 로그인 안 했으면 'login', 키를 안 넣었으면 'key'. 꺼져 있으면 null.
   * (만들기 버튼을 누르기 전에 미리 안내해서 1~2분 기다렸다 실패하는 일이 없게)
   */
  const [gate, setGate] = useState<"login" | "code" | "blocked" | "key" | null>(null);
  useEffect(() => {
    fetch("/api/me/key")
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (d.auth === false) return setGate(null);
        if (res.status === 401 || !d.loggedIn) return setGate("login");
        if (d.member === "blocked") return setGate("blocked");
        if (d.member === "none") return setGate("code");
        setGate(d.hasKey ? null : "key");
      })
      .catch(() => {});
  }, []);
  const gateNotice = gate && (
    <div className="notice notice-info gate">
      {gate === "login" ? (
        <>
          <p style={{ margin: "0 0 12px" }}><b>로그인하면 바로 만들 수 있어요.</b> 구글 계정으로 10초면 돼요.</p>
          <Link className="btn btn-primary" href="/login?next=/">로그인 · 회원가입</Link>
        </>
      ) : gate === "code" ? (
        <>
          <p style={{ margin: "0 0 12px" }}><b>받은 시크릿 코드를 넣으면 바로 쓸 수 있어요.</b> 마이페이지에서 한 번만 넣으면 돼요.</p>
          <Link className="btn btn-primary" href="/mypage">마이페이지에서 코드 넣기</Link>
        </>
      ) : gate === "blocked" ? (
        <p style={{ margin: 0 }}><b>이용이 중지된 계정이에요.</b> 운영자에게 문의해 주세요.</p>
      ) : (
        <>
          <p style={{ margin: "0 0 12px" }}><b>내 OpenAI API 키를 넣으면 바로 만들 수 있어요.</b> 마이페이지에서 한 번만 넣으면 돼요.</p>
          <Link className="btn btn-primary" href="/mypage">마이페이지에서 키 넣기</Link>
        </>
      )}
    </div>
  );
  const blocked = () => {
    if (!gate) return false;
    setError(
      gate === "login"
        ? "먼저 로그인해 주세요."
        : gate === "code"
          ? "먼저 마이페이지에서 시크릿 코드를 넣어 주세요."
          : gate === "blocked"
            ? "이용이 중지된 계정이에요."
            : "먼저 마이페이지에서 OpenAI API 키를 넣어 주세요.",
    );
    window.scrollTo(0, 0);
    return true;
  };

  const startFromUrl = async (target = url) => {
    if (blocked()) return;
    if (!target.trim()) {
      setError("먼저 위 칸에 인스타그램 게시물 주소를 붙여 넣어 주세요.");
      return;
    }
    setError(null);
    setInfo(null);
    viaUrl.current = true;
    prog.begin({ fetch: "run" });
    setStep("loading");
    let extracted: ExtractResult;
    try {
      extracted = await postJson<ExtractResult>("/api/extract", { url: target });
    } catch (e) {
      // 자동 추출 실패 → 수동 업로드 화면으로 안내
      viaUrl.current = false;
      setInfo(`${(e as Error).message}\n괜찮아요! 아래에서 사진을 직접 올리고 글을 붙여 넣으면 똑같이 만들 수 있어요.`);
      setStep("manual");
      return;
    }
    await run(
      {
        request: { imageUrls: extracted.imageUrls, caption: extracted.caption },
        images: extracted.imageUrls.map(proxied),
      },
      "home",
    );
  };

  // 만드는 중·편집 중엔 위 탭으로 다른 화면에 갈 때 한 번 묻는다 (작업물이 사라지므로)
  useEffect(() => {
    const busy = step === "loading" || step === "edit";
    if (busy) document.body.setAttribute(DIRTY_ATTR, "");
    else document.body.removeAttribute(DIRTY_ATTR);
    return () => document.body.removeAttribute(DIRTY_ATTR);
  }, [step]);

  // 인기 게시물 탭의 '각색하기' → /?url=게시물주소 로 들어오면 바로 시작
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current) return;
    const target = new URLSearchParams(window.location.search).get("url");
    if (!target) return;
    autoStarted.current = true;
    window.history.replaceState(null, "", "/");
    setUrl(target);
    startFromUrl(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    try {
      const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
      const prepared = await prepareImages(list);
      setUploads((prev) => [...prev, ...prepared].slice(0, 10));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const startManual = () => {
    if (blocked()) return;
    if (!uploads.length && !slideText.trim()) {
      setError("사진을 올리거나, 글을 붙여 넣어 주세요. (둘 중 하나는 꼭 필요해요)");
      return;
    }
    run(
      {
        request: {
          imageDataUrls: uploads.map((u) => u.forAi),
          slideText,
          caption: manualCaption,
        },
        images: uploads.map((u) => u.display),
      },
      "manual",
    );
  };

  const restart = () => {
    setStep("home");
    setError(null);
    setInfo(null);
    setUrl("");
    setUploads([]);
    setSlideText("");
    setManualCaption("");
    setSlides([]);
    setSource(null);
    setDmContent(null);
  };

  return (
    <main className="page">
      {step === "loading" && (
        <ProgressPanel {...prog} />
      )}

      {step === "home" && (
        <>
          <h1>사진 콘텐츠 만들기</h1>
          {gateNotice}
          <p className="lead">주소만 넣으면 새 사진·새 글로 다시 만들어 드려요.</p>

          {error && <div className="notice notice-error" role="alert">{error}</div>}

          <div className="card stack">
            <label className="field-label" htmlFor="url">인스타그램 게시물 주소</label>
            <input
              id="url"
              type="url"
              inputMode="url"
              placeholder="여기에 주소 붙여 넣기"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && startFromUrl()}
              autoComplete="off"
            />
            <button className="btn btn-primary btn-huge" onClick={() => startFromUrl()}>
              새로 만들기 ▶
            </button>
            <p className="muted small" style={{ margin: 0 }}>
              주소 얻는 법: 인스타그램 게시물 오른쪽 위 ⋯ (또는 종이비행기) → <b>링크 복사</b>
            </p>
          </div>

          <div style={{ textAlign: "center" }}>
            <button className="link-btn" onClick={() => { setError(null); setStep("manual"); }}>
              주소로 안 되나요? 사진을 직접 올려서 만들기
            </button>
          </div>
        </>
      )}

      {step === "manual" && (
        <>
          <h1>직접 올려서 만들기</h1>
          {gateNotice}
          <p className="lead">사진을 올리고, 글이 있으면 붙여 넣어 주세요. 사진 속 글씨는 AI가 읽어요.</p>

          {info && <div className="notice notice-info" style={{ whiteSpace: "pre-line" }}>{info}</div>}
          {error && <div className="notice notice-error" role="alert">{error}</div>}

          <section className="card stack">
            <h2 style={{ margin: 0 }}>① 사진 (최대 10장)</h2>
            <label className="btn btn-primary btn-block">
              📷 사진 고르기
              <input type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            </label>
            {uploads.length > 0 && (
              <>
                <div className="thumbs">
                  {uploads.map((u, i) => (
                    <div className="thumb" key={i}>
                      <img src={u.display} alt={`${i + 1}번째 사진`} />
                      <span>{i + 1}</span>
                    </div>
                  ))}
                </div>
                <button className="btn btn-secondary" onClick={() => setUploads([])}>사진 모두 지우기</button>
              </>
            )}
            <p className="muted small" style={{ margin: 0 }}>순서대로 골라 주세요. 고른 순서가 슬라이드 순서가 돼요.</p>
          </section>

          <section className="card stack">
            <h2 style={{ margin: 0 }}>② 사진 속 글 (선택)</h2>
            <textarea
              rows={6}
              placeholder={"장마다 빈 줄로 나눠 붙여 넣어 주세요.\n\n예)\n여름 필수템 3가지\n\n첫 번째, 휴대용 선풍기"}
              value={slideText}
              onChange={(e) => setSlideText(e.target.value)}
            />
            <h2 style={{ margin: "12px 0 0" }}>③ 원래 캡션 (선택)</h2>
            <textarea
              rows={4}
              placeholder="게시물 아래 본문 글이 있으면 붙여 넣어 주세요."
              value={manualCaption}
              onChange={(e) => setManualCaption(e.target.value)}
            />
          </section>

          <button className="btn btn-primary btn-huge" onClick={startManual}>
            새로 만들기 ▶
          </button>
          <div style={{ textAlign: "center", marginTop: 12 }}>
            <button className="link-btn" onClick={restart}>← 주소 넣는 화면으로</button>
          </div>
        </>
      )}

      {step === "edit" && error && <div className="notice notice-error" role="alert">{error}</div>}
      {step === "edit" && info && <div className="notice notice-info" style={{ whiteSpace: "pre-line" }}>{info}</div>}
      {step === "edit" && source && (
        <Editor
          key={`${recipe}-${commerce}`}
          recipe={recipe}
          commerce={commerce}
          slides={slides}
          captionBody={caption}
          dmContent={dmContent}
          onChangeSlides={setSlides}
          // 다시 각색: 글만 새로 쓰고, 지금 사진(사용자가 바꾼 것 포함)은 그대로 둔다
          onRemixAgain={() => runRemix(source, "edit", slides.map((s) => s.image))}
          onRestart={restart}
        />
      )}
    </main>
  );
}

