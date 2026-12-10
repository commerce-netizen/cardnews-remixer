import { NextResponse } from "next/server";
import { currentUser } from "@/lib/supabase/server";
import { AUTH_ENABLED } from "@/lib/supabase/env";
import { canSee, getSettings } from "@/lib/shortform/settings";

export const runtime = "nodejs";

/** 맨 위 '숏폼 영상' 탭을 보여 줄지 */
export async function GET() {
  const s = await getSettings();
  const user = AUTH_ENABLED ? await currentUser() : null;
  return NextResponse.json({ show: canSee(s, user) });
}
