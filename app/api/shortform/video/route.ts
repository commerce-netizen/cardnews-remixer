import { fetchCdnVideo } from "@/lib/instagram";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";
export const maxDuration = 60;

/** 인스타 영상을 우리 주소로 넘겨준다 (브라우저가 장면을 캡처하려면 같은 출처여야 함) */
export async function GET(req: Request) {
  try {
    await requireShortform();
    const u = new URL(req.url).searchParams.get("u") ?? "";
    const res = await fetchCdnVideo(u);
    return new Response(res.body, {
      headers: { "Content-Type": res.headers.get("content-type") ?? "video/mp4", "Cache-Control": "private, max-age=3600" },
    });
  } catch (e) {
    return fail(e, "video");
  }
}
