import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/members";
import { currentUser } from "@/lib/supabase/server";
import { getSettings, saveSettings, type Mode } from "@/lib/shortform/settings";

export const runtime = "nodejs";

async function admin() {
  return isAdmin(await currentUser());
}

/** 관리자: 숏폼 탭 공개 단계 + 테스터 이메일 보기/바꾸기 */
export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: "관리자만 볼 수 있어요." }, { status: 403 });
  return NextResponse.json(await getSettings(true));
}

export async function PUT(req: Request) {
  if (!(await admin())) return NextResponse.json({ error: "관리자만 바꿀 수 있어요." }, { status: 403 });
  const b = ((await req.json().catch(() => ({}))) ?? {}) as { mode?: Mode; testers?: unknown };
  if (b.mode !== "off" && b.mode !== "admin" && b.mode !== "all") return NextResponse.json({ error: "잘못된 값이에요." }, { status: 400 });
  try {
    const cur = await getSettings(true);
    return NextResponse.json({ ok: true, ...(await saveSettings({ mode: b.mode, testers: b.testers ?? cur.testers })) });
  } catch (e) {
    console.error("[shortform/settings]", e);
    return NextResponse.json({ error: "저장하지 못했어요. Supabase 에 shortform.sql 을 먼저 실행했는지 확인해 주세요." }, { status: 500 });
  }
}
