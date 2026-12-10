import { NextResponse } from "next/server";
import { MODELS, estimate, submit } from "@/lib/shortform/hf";
import { hfKeyFor } from "@/lib/shortform/key";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";
export const maxDuration = 60;

type Body = { videoUrl?: string; imageUrls?: string[]; prompt?: string; resolution?: string; estimateOnly?: boolean };

const okUrl = (u: unknown): u is string => typeof u === "string" && /^(https:\/\/|mock:\/\/)/.test(u) && u.length <= 2083;

/** 젠주츠(원본 움직임 + 바꾼 사람·배경) — estimateOnly 면 예상 비용만 */
export async function POST(req: Request) {
  try {
    const user = await requireShortform();
    const key = await hfKeyFor(user);
    const b = ((await req.json().catch(() => ({}))) ?? {}) as Body;
    const imageUrls = (b.imageUrls ?? []).filter(okUrl).slice(0, 8);
    if (!okUrl(b.videoUrl) || !imageUrls.length) return NextResponse.json({ error: "영상이나 바꾼 장면이 없어요." }, { status: 400 });
    const resolution = b.resolution === "1080p" || b.resolution === "480p" ? b.resolution : "720p";
    const input = { video_url: b.videoUrl, image_urls: imageUrls, prompt: (b.prompt ?? "").slice(0, 4000), resolution };
    if (b.estimateOnly) return NextResponse.json({ usd: await estimate(key, MODELS.genjutsu, input) });
    return NextResponse.json({ id: await submit(key, MODELS.genjutsu, input) });
  } catch (e) {
    return fail(e, "genjutsu");
  }
}
