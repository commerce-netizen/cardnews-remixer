import { NextResponse } from "next/server";
import { appUrl } from "@/lib/autodm/config";
import { autodmUser, makeState } from "@/lib/autodm/guard";
import { authorizeUrl } from "@/lib/autodm/instagram";
import { credsOf, getSettings } from "@/lib/autodm/settings";

export const runtime = "nodejs";

/** '인스타그램 연결하기' → 인스타 로그인·권한 동의 화면으로 */
export async function GET(req: Request) {
  const user = await autodmUser();
  if (user instanceof NextResponse) {
    if (user.status === 401) return NextResponse.redirect(new URL("/login?next=/autodm", req.url));
    return user;
  }
  try {
    return NextResponse.redirect(authorizeUrl(credsOf(await getSettings()), `${appUrl(req)}/api/autodm/callback`, makeState(user.id)));
  } catch (e) {
    return NextResponse.redirect(new URL(`/autodm?error=${encodeURIComponent((e as Error).message)}`, req.url));
  }
}
