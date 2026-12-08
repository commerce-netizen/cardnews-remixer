import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/members";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { currentUser } from "@/lib/supabase/server";
import { getSettings } from "@/lib/autodm/settings";
import { isReviewer } from "@/lib/autodm/guard";

export const runtime = "nodejs";

/** 맨 위 '자동 DM' 탭을 보여 줄지 (꺼짐 → 안 보임 / 관리자만 → 관리자에게만 / 모두 → 전부) */
export async function GET() {
  const { mode } = await getSettings();
  if (mode === "all") return NextResponse.json({ show: true });
  if (mode === "off") return NextResponse.json({ show: false });
  const user = AUTH_ENABLED ? await currentUser() : null;
  return NextResponse.json({ show: !AUTH_ENABLED || isAdmin(user) || isReviewer(user?.email) });
}
