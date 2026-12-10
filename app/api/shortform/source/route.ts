import { NextResponse } from "next/server";
import { extractReel } from "@/lib/instagram";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";
export const maxDuration = 90;

/** 릴스 링크 → 영상 주소 + 캡션 */
export async function POST(req: Request) {
  try {
    await requireShortform();
    const { url } = ((await req.json().catch(() => ({}))) ?? {}) as { url?: string };
    const r = await extractReel(url ?? "");
    return NextResponse.json({ ...r, proxyUrl: `/api/shortform/video?u=${encodeURIComponent(r.videoUrl)}` });
  } catch (e) {
    return fail(e, "source");
  }
}
