import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/members";
import { currentUser } from "@/lib/supabase/server";
import { getMode, setMode, type Mode } from "@/lib/shortform/settings";

export const runtime = "nodejs";

async function admin() {
  const user = await currentUser();
  return isAdmin(user);
}

/** 관리자: 숏폼 탭 공개 단계 보기/바꾸기 */
export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: "관리자만 볼 수 있어요." }, { status: 403 });
  return NextResponse.json({ mode: await getMode(true) });
}

export async function PUT(req: Request) {
  if (!(await admin())) return NextResponse.json({ error: "관리자만 바꿀 수 있어요." }, { status: 403 });
  const { mode } = ((await req.json().catch(() => ({}))) ?? {}) as { mode?: Mode };
  if (mode !== "off" && mode !== "admin" && mode !== "all") return NextResponse.json({ error: "잘못된 값이에요." }, { status: 400 });
  try {
    await setMode(mode);
  } catch (e) {
    console.error("[shortform/settings]", e);
    return NextResponse.json({ error: "저장하지 못했어요. Supabase 에 shortform.sql 을 먼저 실행했는지 확인해 주세요." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, mode });
}
