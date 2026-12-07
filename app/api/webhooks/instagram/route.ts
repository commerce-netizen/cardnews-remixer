import { NextResponse, after } from "next/server";
import { featureOn } from "@/lib/autodm/config";
import { handleWebhook, type WebhookBody } from "@/lib/autodm/engine";
import { validSignature } from "@/lib/autodm/guard";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Meta 웹훅 등록 확인 (Meta 개발자 화면에서 '확인 및 저장' 누를 때 1번) */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const want = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN;
  if (q.get("hub.mode") === "subscribe" && want && q.get("hub.verify_token") === want) {
    return new Response(q.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("forbidden", { status: 403 });
}

/** 새 댓글 알림 — 바로 200으로 답하고(늦으면 Meta가 다시 보냄) 처리는 뒤에서 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get("x-hub-signature-256"))) return new Response("bad signature", { status: 401 });
  if (!featureOn()) return NextResponse.json({ ok: true });
  let body: WebhookBody;
  try {
    body = JSON.parse(raw) as WebhookBody;
  } catch {
    return new Response("bad json", { status: 400 });
  }
  after(() => handleWebhook(body));
  return NextResponse.json({ ok: true });
}
