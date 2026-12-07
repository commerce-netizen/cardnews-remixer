import { NextResponse } from "next/server";
import { adminOnly } from "@/lib/admin-guard";
import { appUrl } from "@/lib/autodm/config";
import { getSettings, saveSettings, type Mode } from "@/lib/autodm/settings";

export const runtime = "nodejs";

/** 관리자: 자동 DM 운영 설정 보기 (시크릿은 끝 4자리만) */
export async function GET(req: Request) {
  const admin = await adminOnly();
  if (admin instanceof NextResponse) return admin;
  const s = await getSettings(true);
  const base = appUrl(req);
  return NextResponse.json({
    mode: s.mode,
    appId: s.appId,
    configId: s.configId,
    hasSecret: !!s.appSecret,
    secretLast4: s.secretLast4,
    verifyToken: s.verifyToken,
    redirectUrl: `${base}/api/autodm/callback`,
    webhookUrl: `${base}/api/webhooks/instagram`,
  });
}

/** 관리자: 켜기/끄기·앱 ID·시크릿 저장 */
export async function PUT(req: Request) {
  const admin = await adminOnly();
  if (admin instanceof NextResponse) return admin;
  const b = (await req.json().catch(() => null)) as { mode?: Mode; appId?: string; appSecret?: string; configId?: string } | null;
  if (b?.mode && !["off", "admin", "all"].includes(b.mode)) return NextResponse.json({ error: "잘못된 값이에요." }, { status: 400 });
  if (b?.appId !== undefined && b.appId.trim() && !/^\d{5,25}$/.test(b.appId.trim())) return NextResponse.json({ error: "앱 ID는 숫자만 있어요. 다시 확인해 주세요." }, { status: 400 });
  if (b?.configId !== undefined && b.configId.trim() && !/^\d{5,25}$/.test(b.configId.trim())) return NextResponse.json({ error: "구성 ID는 숫자만 있어요. 다시 확인해 주세요." }, { status: 400 });
  if (b?.appSecret && !/^[0-9a-f]{20,64}$/i.test(b.appSecret.trim())) return NextResponse.json({ error: "앱 시크릿 모양이 아니에요. 다시 복사해 주세요." }, { status: 400 });
  try {
    await saveSettings({ mode: b?.mode, appId: b?.appId, configId: b?.configId, appSecret: b?.appSecret || undefined });
  } catch (e) {
    console.error("[autodm/settings]", (e as Error).message);
    return NextResponse.json({ error: "저장하지 못했어요. Supabase에 autodm.sql을 실행했는지 확인해 주세요." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
