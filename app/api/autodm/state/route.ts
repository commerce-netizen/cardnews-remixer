import { NextResponse } from "next/server";
import { MOCK, appCreds } from "@/lib/autodm/config";
import { autodmUser } from "@/lib/autodm/guard";
import { listAccounts, listAutomations, publicAccount, publicAutomation } from "@/lib/autodm/store";

export const runtime = "nodejs";

/** 자동 DM 화면에 필요한 것: 연결한 계정 + 만든 자동 DM */
export async function GET() {
  const user = await autodmUser();
  if (user instanceof NextResponse) return user;
  const accounts = await listAccounts(user.id);
  const ids = accounts.map((a) => a.id);
  const automations = (await listAutomations(user.id)).filter((a) => ids.includes(a.accountId));
  return NextResponse.json({
    ready: !!appCreds() || MOCK,
    mock: MOCK,
    accounts: accounts.map(publicAccount),
    automations: automations.map(publicAutomation),
  });
}
