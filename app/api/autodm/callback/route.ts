import { NextResponse } from "next/server";
import { appUrl } from "@/lib/autodm/config";
import { autodmUser, readState } from "@/lib/autodm/guard";
import { assignedAccounts, exchangeCode, subscribeWebhooks } from "@/lib/autodm/instagram";
import { saveAccount } from "@/lib/autodm/store";
import { credsOf, getSettings } from "@/lib/autodm/settings";

export const runtime = "nodejs";

/** 인스타 로그인에서 돌아오는 곳 — 토큰 받고, 프로필 확인하고, 댓글 알림 구독까지 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => NextResponse.redirect(new URL(`/autodm?${q}`, appUrl(req)));
  if (url.searchParams.get("error")) return back(`error=${encodeURIComponent("인스타그램 연결을 취소했어요.")}`);

  const user = await autodmUser();
  if (user instanceof NextResponse) return back(`error=${encodeURIComponent("로그인이 풀렸어요. 다시 로그인한 뒤 연결해 주세요.")}`);
  const who = readState(url.searchParams.get("state"));
  if (!who || who !== user.id) return back(`error=${encodeURIComponent("연결 시간이 지났어요. 다시 눌러 주세요.")}`);
  const code = url.searchParams.get("code");
  if (!code) return back(`error=${encodeURIComponent("인스타그램에서 연결 정보를 받지 못했어요.")}`);

  try {
    const t = await exchangeCode(credsOf(await getSettings()), code, `${appUrl(req)}/api/autodm/callback`);
    const list = await assignedAccounts(t.token);
    if (!list.length) return back(`error=${encodeURIComponent("연결할 인스타 계정을 고르지 않았어요. 다시 연결하면서 인스타 계정을 선택해 주세요.")}`);
    const done: string[] = [];
    let taken = false;
    for (const p of list) {
      try {
        await saveAccount(user.id, p, t.token, t.expiresAt);
        await subscribeWebhooks(t.token, p.igUserId);
        done.push(p.username);
      } catch (e) {
        if ((e as Error).message === "TAKEN") taken = true;
        else throw e;
      }
    }
    if (!done.length && taken) return back(`error=${encodeURIComponent("이 인스타 계정은 다른 회원이 이미 연결했어요.")}`);
    return back(`connected=${encodeURIComponent(done.join(", @"))}`);
  } catch (e) {
    const m = (e as Error).message;
    console.error("[autodm/callback]", m);
    if (m === "TAKEN") return back(`error=${encodeURIComponent("이 인스타 계정은 다른 회원이 이미 연결했어요.")}`);
    return back(`error=${encodeURIComponent("인스타그램 연결에 실패했어요. 잠시 뒤 다시 해 주세요.")}`);
  }
}
