import { NextResponse } from "next/server";
import { requestApiKey } from "@/lib/user-key";
import { withApiKey } from "@/lib/openai";
import { makePlan } from "@/lib/shortform/script";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";
export const maxDuration = 120;

type Body = { frames?: { t: number; dataUrl: string }[]; caption?: string; keyword?: string; duration?: number };

/** 장면 캡처 + 캡션 + 댓글 키워드 → 한국어 자막·캡션 + 바꿀 기준 장면 */
export async function POST(req: Request) {
  try {
    const { tester } = await requireShortform();
    const b = ((await req.json().catch(() => ({}))) ?? {}) as Body;
    const keyword = (b.keyword ?? "").trim().slice(0, 20);
    if (!keyword) return NextResponse.json({ error: "댓글 키워드를 넣어 주세요." }, { status: 400 });
    const frames = (b.frames ?? []).filter((f) => typeof f.dataUrl === "string" && f.dataUrl.startsWith("data:image/")).slice(0, 12);
    if (!frames.length) return NextResponse.json({ error: "영상 장면을 읽지 못했어요." }, { status: 400 });
    const key = await requestApiKey({ operatorFallback: tester });
    const plan = await withApiKey(key, () =>
      makePlan({ frames, caption: (b.caption ?? "").slice(0, 3000), keyword, duration: Math.max(1, Number(b.duration) || 10) }),
    );
    return NextResponse.json(plan);
  } catch (e) {
    return fail(e, "plan");
  }
}
