import { NextResponse } from "next/server";
import { makePersona } from "@/lib/persona";
import { isImageGenEnabled } from "@/lib/image-gen";
import { errorStatus, friendlyError, withApiKey } from "@/lib/openai";
import { requestApiKey, statusOf } from "@/lib/user-key";

export const runtime = "nodejs";
export const maxDuration = 240;

/** 사람이 나오는 장들에 같이 쓸 '기준 인물' 정면 사진 (원본 인물 분위기만 딴 새 인물) */
export async function POST(req: Request) {
  if (!isImageGenEnabled()) return NextResponse.json({ error: "AI 새 사진 기능이 꺼져 있어요." }, { status: 403 });
  let key: string;
  try {
    key = await requestApiKey();
  } catch (e) {
    return NextResponse.json({ error: friendlyError(e) }, { status: statusOf(e, 500) });
  }
  const body = (await req.json().catch(() => null)) as { images?: string[] } | null;
  try {
    return NextResponse.json({ image: await withApiKey(key, () => makePersona((body?.images ?? []).slice(0, 3))) });
  } catch (e) {
    console.error("[persona]", e);
    return NextResponse.json({ error: friendlyError(e) }, { status: errorStatus(e) });
  }
}
