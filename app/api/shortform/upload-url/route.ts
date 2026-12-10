import { NextResponse } from "next/server";
import { MOCK, presign } from "@/lib/shortform/hf";
import { hfKeyFor } from "@/lib/shortform/key";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";

/** 영상 파일 직접 올리기 — 브라우저가 힉스필드 저장소로 바로 올릴 주소 (키는 브라우저로 안 감) */
export async function POST() {
  try {
    const user = await requireShortform();
    if (MOCK) return NextResponse.json({ mock: true });
    const p = await presign(await hfKeyFor(user), "video/mp4");
    return NextResponse.json(p);
  } catch (e) {
    return fail(e, "upload-url");
  }
}
