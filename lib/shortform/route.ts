import { NextResponse } from "next/server";
import { UserFacingError } from "@/lib/errors";
import { errorStatus, friendlyError } from "@/lib/openai";
import { statusOf } from "@/lib/user-key";
import { HfError } from "./hf";
import { HiddenError } from "./settings";

/** 숏폼 API 공통 오류 응답 — 사용자용 한글 문구 + 알맞은 상태 코드 */
export function fail(e: unknown, where: string) {
  if (!(e instanceof UserFacingError)) console.error(`[shortform/${where}]`, e);
  const status =
    e instanceof HfError ? e.status : e instanceof HiddenError ? 404 : e instanceof UserFacingError ? statusOf(e, 400) : errorStatus(e);
  return NextResponse.json({ error: friendlyError(e) }, { status });
}
