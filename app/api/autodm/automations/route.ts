import { NextResponse } from "next/server";
import { armNext, cleanConfig } from "@/lib/autodm/config";
import { autodmUser } from "@/lib/autodm/guard";
import { accountById, createAutomation, publicAutomation } from "@/lib/autodm/store";

export const runtime = "nodejs";

/** 새 자동 DM 만들기 */
export async function POST(req: Request) {
  const user = await autodmUser();
  if (user instanceof NextResponse) return user;
  const body = (await req.json().catch(() => null)) as { accountId?: string; name?: string; enabled?: boolean; config?: unknown } | null;
  const a = await accountById(body?.accountId ?? "");
  if (!a || a.userId !== user.id) return NextResponse.json({ error: "연결된 인스타 계정을 먼저 골라 주세요." }, { status: 400 });
  const { config, problems } = cleanConfig(body?.config);
  const enabled = body?.enabled !== false;
  if (enabled && problems.length) return NextResponse.json({ error: problems[0] }, { status: 400 });
  const name = (body?.name ?? "").trim().slice(0, 60) || "새 자동 DM";
  const row = await createAutomation(user.id, a.id, name, enabled, armNext(config, enabled));
  return NextResponse.json({ automation: publicAutomation(row) });
}
