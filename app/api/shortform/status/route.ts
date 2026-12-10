import { NextResponse } from "next/server";
import { status } from "@/lib/shortform/hf";
import { hfKeyFor } from "@/lib/shortform/key";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";

/** 힉스필드 요청 진행 상태 (내 키로만 조회 — 남의 요청은 힉스필드가 404) */
export async function GET(req: Request) {
  try {
    const user = await requireShortform();
    const id = new URL(req.url).searchParams.get("id") ?? "";
    return NextResponse.json(await status(await hfKeyFor(user), id));
  } catch (e) {
    return fail(e, "status");
  }
}
