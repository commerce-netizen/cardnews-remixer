import { NextResponse } from "next/server";
import { autodmUser } from "@/lib/autodm/guard";
import { listMedia } from "@/lib/autodm/instagram";
import { accountById, accountToken } from "@/lib/autodm/store";

export const runtime = "nodejs";

/** 내 게시물 목록 (자동 DM 걸 게시물 고르기) */
export async function GET(req: Request) {
  const user = await autodmUser();
  if (user instanceof NextResponse) return user;
  const q = new URL(req.url).searchParams;
  const a = await accountById(q.get("account") ?? "");
  if (!a || a.userId !== user.id) return NextResponse.json({ error: "계정을 찾지 못했어요." }, { status: 404 });
  try {
    return NextResponse.json(await listMedia(await accountToken(a), a.igUserId, q.get("after") ?? undefined));
  } catch (e) {
    console.error("[autodm/media]", (e as Error).message);
    return NextResponse.json({ error: "게시물을 불러오지 못했어요. 계정을 다시 연결해 보세요." }, { status: 502 });
  }
}
