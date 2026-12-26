import { NextResponse } from "next/server";
import { armNext, cleanConfig } from "@/lib/autodm/config";
import { autodmUser } from "@/lib/autodm/guard";
import { accountById, automationById, deleteAutomation, publicAutomation, updateAutomation } from "@/lib/autodm/store";

export const runtime = "nodejs";

async function own(id: string, userId: string) {
  const a = await automationById(id);
  return a && a.userId === userId ? a : null;
}

/** 고치기 / 켜고 끄기 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await autodmUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  const cur = await own(id, user.id);
  if (!cur) return NextResponse.json({ error: "자동 DM을 찾지 못했어요." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { accountId?: string; name?: string; enabled?: boolean; config?: unknown } | null;

  const patch: Parameters<typeof updateAutomation>[1] = {};
  const config = body?.config !== undefined ? cleanConfig(body.config).config : cur.config;
  if (body?.config !== undefined) patch.config = config;
  if (typeof body?.name === "string") patch.name = body.name.trim().slice(0, 60) || cur.name;
  if (typeof body?.enabled === "boolean") patch.enabled = body.enabled;
  if (body?.accountId && body.accountId !== cur.accountId) {
    const acc = await accountById(body.accountId);
    if (!acc || acc.userId !== user.id) return NextResponse.json({ error: "계정을 찾지 못했어요." }, { status: 400 });
    patch.accountId = acc.id;
  }
  if (patch.enabled ?? cur.enabled) {
    const { problems } = cleanConfig(config);
    if (problems.length) return NextResponse.json({ error: problems[0] }, { status: 400 });
  }
  // '다음 게시물' 대기 시각: 켜질 때 기록, 꺼지면 지움 (이미 대기 중이면 유지)
  const armed = armNext(config, patch.enabled ?? cur.enabled, cur.config);
  if (armed.armedAt !== (cur.config.armedAt ?? null) || patch.config) patch.config = armed;
  await updateAutomation(id, patch);
  const fresh = await automationById(id);
  return NextResponse.json({ automation: fresh ? publicAutomation(fresh) : null });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await autodmUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  if (!(await own(id, user.id))) return NextResponse.json({ error: "자동 DM을 찾지 못했어요." }, { status: 404 });
  await deleteAutomation(id);
  return NextResponse.json({ ok: true });
}
