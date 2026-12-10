import { NextResponse } from "next/server";
import { fetchCdnVideo } from "@/lib/instagram";
import { MOCK, uploadBytes } from "@/lib/shortform/hf";
import { hfKeyFor } from "@/lib/shortform/key";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";
export const maxDuration = 90;

/** 인스타 원본 영상을 받아 힉스필드 저장소에 올린다 (인스타 주소는 금방 만료되므로) → 힉스필드 주소 */
export async function POST(req: Request) {
  try {
    const user = await requireShortform();
    const key = await hfKeyFor(user);
    const { cdnUrl } = ((await req.json().catch(() => ({}))) ?? {}) as { cdnUrl?: string };
    if (MOCK) return NextResponse.json({ videoUrl: cdnUrl }); // 데모: 인스타 주소 그대로
    const res = await fetchCdnVideo(cdnUrl ?? "");
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 60 * 1024 * 1024) return NextResponse.json({ error: "영상이 너무 커요(60MB 넘음)." }, { status: 400 });
    const videoUrl = await uploadBytes(key, buf, "video/mp4");
    return NextResponse.json({ videoUrl });
  } catch (e) {
    return fail(e, "prepare-video");
  }
}
