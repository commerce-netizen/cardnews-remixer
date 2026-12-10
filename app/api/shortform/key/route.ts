import { NextResponse } from "next/server";
import { seal } from "@/lib/secret-box";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { currentUser, supabaseAdmin } from "@/lib/supabase/server";
import { isAdmin } from "@/lib/members";
import { HfError, MOCK, checkKey } from "@/lib/shortform/hf";
import { normalizeHfKey } from "@/lib/shortform/key";
import { canSee, getMode } from "@/lib/shortform/settings";

export const runtime = "nodejs";

/** 내 힉스필드 키 상태 (끝 4자리만) — 숏폼 탭을 볼 수 있는 사람에게만 */
export async function GET() {
  if (!AUTH_ENABLED) return NextResponse.json({ show: true, hasKey: MOCK || !!process.env.HIGGSFIELD_API_KEY });
  const user = await currentUser();
  if (!user) return NextResponse.json({ show: false }, { status: 401 });
  const show = canSee(await getMode(), user);
  if (!show) return NextResponse.json({ show: false });
  const { data } = await supabaseAdmin().from("shortform_secrets").select("key_last4, updated_at").eq("user_id", user.id).maybeSingle();
  const serverKey = isAdmin(user) && !data && !!process.env.HIGGSFIELD_API_KEY;
  return NextResponse.json({ show, hasKey: !!data || serverKey, serverKey, last4: data?.key_last4 ?? null, updatedAt: data?.updated_at ?? null });
}

/** 키 저장 — 힉스필드에 실제로 붙어 보고(비용 없는 견적 조회) 맞으면 암호화해서 저장 */
export async function PUT(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  if (!canSee(await getMode(), user)) return NextResponse.json({ error: "아직 열리지 않은 기능이에요." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { id?: string; secret?: string } | null;
  const key = normalizeHfKey(body?.id ?? "", body?.secret);
  if (!key) return NextResponse.json({ error: "키 ID 와 시크릿을 둘 다 그대로 붙여 넣어 주세요." }, { status: 400 });
  try {
    await checkKey(key);
  } catch (e) {
    return NextResponse.json({ error: e instanceof HfError ? e.message : "힉스필드 연결 확인 중 문제가 생겼어요." }, { status: 400 });
  }
  const { error } = await supabaseAdmin()
    .from("shortform_secrets")
    .upsert({ user_id: user.id, hf_key_enc: seal(key), key_last4: key.slice(-4), updated_at: new Date().toISOString() });
  if (error) {
    console.error("[shortform/key]", error);
    return NextResponse.json({ error: "저장하지 못했어요. 잠시 뒤 다시 눌러 주세요." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, last4: key.slice(-4) });
}

export async function DELETE() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  await supabaseAdmin().from("shortform_secrets").delete().eq("user_id", user.id);
  return NextResponse.json({ ok: true });
}
