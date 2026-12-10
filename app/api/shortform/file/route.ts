import { status } from "@/lib/shortform/hf";
import { fetchCdnVideo } from "@/lib/instagram";
import { hfKeyFor } from "@/lib/shortform/key";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * 완성 영상을 우리 주소로 넘겨준다 — 브라우저가 자막을 얹어 다시 녹화하려면 같은 출처여야 한다.
 * 주소를 직접 받지 않고 요청 번호로 힉스필드에 다시 물어 받은 주소만 연다 (아무 주소나 열지 않게).
 */
export async function GET(req: Request) {
  try {
    const user = await requireShortform();
    const id = new URL(req.url).searchParams.get("id") ?? "";
    const r = await status(await hfKeyFor(user), id);
    if (r.status !== "completed" || !r.url) return Response.json({ error: "아직 완성되지 않았어요." }, { status: 409 });
    // 데모 모드: 결과 = 인스타 원본 주소
    const res = r.url.startsWith("https://") && /cdninstagram|fbcdn/.test(r.url) ? await fetchCdnVideo(r.url) : await fetch(r.url, { signal: AbortSignal.timeout(50_000) });
    if (!res.ok) return Response.json({ error: "완성 영상을 받지 못했어요." }, { status: 502 });
    return new Response(res.body, { headers: { "Content-Type": res.headers.get("content-type") ?? "video/mp4", "Cache-Control": "private, max-age=3600" } });
  } catch (e) {
    return fail(e, "file");
  }
}
