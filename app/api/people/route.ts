import { NextResponse } from "next/server";
import { classifyPeople } from "@/lib/persona";
import { isImageGenEnabled } from "@/lib/image-gen";
import { errorStatus, friendlyError, withApiKey } from "@/lib/openai";
import { requestApiKey, statusOf } from "@/lib/user-key";

export const runtime = "nodejs";
export const maxDuration = 60;

/** 어느 장에 사람이 주인공으로 나오는지 (작게 줄인 사진들을 한 번에) */
export async function POST(req: Request) {
  if (!isImageGenEnabled()) return NextResponse.json({ people: [] });
  let key: string;
  try {
    key = await requestApiKey();
  } catch (e) {
    return NextResponse.json({ error: friendlyError(e) }, { status: statusOf(e, 500) });
  }
  const body = (await req.json().catch(() => null)) as { images?: (string | null)[] } | null;
  try {
    return NextResponse.json({ people: await withApiKey(key, () => classifyPeople((body?.images ?? []).slice(0, 20))) });
  } catch (e) {
    console.error("[people]", e);
    return NextResponse.json({ error: friendlyError(e) }, { status: errorStatus(e) });
  }
}
