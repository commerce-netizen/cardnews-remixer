import { NextResponse } from "next/server";
import { MODELS, submit, uploadBytes } from "@/lib/shortform/hf";
import { hfKeyFor } from "@/lib/shortform/key";
import { editPrompt } from "@/lib/shortform/prompts";
import { requireShortform } from "@/lib/shortform/settings";
import { fail } from "@/lib/shortform/route";

export const runtime = "nodejs";
export const maxDuration = 60;

type Body = { people?: string; product?: string; items?: { dataUrl: string; change?: string }[] };

/** 기준 장면 사진들을 힉스필드에 올리고 '한국 사람·배경 + 글자 지우기' 편집을 맡긴다 → 요청 번호들 */
export async function POST(req: Request) {
  try {
    const user = await requireShortform();
    const key = await hfKeyFor(user);
    const b = ((await req.json().catch(() => ({}))) ?? {}) as Body;
    const items = (b.items ?? []).slice(0, 3);
    if (!items.length) return NextResponse.json({ error: "바꿀 장면이 없어요." }, { status: 400 });
    const plan = { people: (b.people ?? "").slice(0, 500), product: (b.product ?? "").slice(0, 500) };
    const ids = await Promise.all(
      items.map(async (it) => {
        const m = it.dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
        if (!m) throw new Error("장면 사진 형식이 올바르지 않아요.");
        const url = await uploadBytes(key, Buffer.from(m[2], "base64"), m[1]);
        return submit(key, MODELS.edit, {
          prompt: editPrompt(plan, (it.change ?? "").slice(0, 500)),
          image_urls: [url],
          aspect_ratio: "9:16",
          resolution: "2k",
          prompt_extend: false,
        });
      }),
    );
    return NextResponse.json({ ids });
  } catch (e) {
    return fail(e, "keyframes");
  }
}
