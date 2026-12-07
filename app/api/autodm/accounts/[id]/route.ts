import { NextResponse } from "next/server";
import { autodmUser } from "@/lib/autodm/guard";
import { accountById, setAccountStatus } from "@/lib/autodm/store";

export const runtime = "nodejs";

/** 연결 끊기 — 자동화는 남겨 두고(다시 연결하면 그대로) 알림 처리만 멈춘다 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await autodmUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  const a = await accountById(id);
  if (!a || a.userId !== user.id) return NextResponse.json({ error: "계정을 찾지 못했어요." }, { status: 404 });
  await setAccountStatus(id, "disconnected");
  return NextResponse.json({ ok: true });
}
