import { zodTextFormat } from "openai/helpers/zod";
import type { ResponseInputContent } from "openai/resources/responses/responses";
import { z } from "zod";
import { TEXT_MODEL, isMockMode, openai } from "@/lib/openai";

/**
 * 숏폼 대본 — 원본 영상 장면 여러 장(시간 표시)과 캡션을 보고
 *  1) 화면에 얹힌 글자(자막·제목·워터마크·아이디·로고·스티커)의 위치를 찾고 → 화면에서 블러로 가린다
 *  2) 원본 자막 흐름을 한국어 자막(상단 제목 + 장면 자막)과 캡션으로 새로 각색한다
 * 댓글 키워드와 마지막 CTA 는 사용자가 넣은 그대로 쓴다.
 */
const Box = z.object({
  x: z.number().describe("왼쪽 끝 (화면 너비 대비 0~1)"),
  y: z.number().describe("위쪽 끝 (화면 높이 대비 0~1)"),
  w: z.number().describe("너비 (0~1)"),
  h: z.number().describe("높이 (0~1)"),
  kind: z.enum(["subtitle", "title", "watermark", "sticker"]),
});

const PlanSchema = z.object({
  boxes: z
    .array(Box)
    .describe(
      "영상 위에 편집으로 얹힌 글자·워터마크·아이디(@...)·로고·이모지 스티커가 나오는 영역. 어느 한 장면에라도 나오면 포함. " +
        "같은 자리에 바뀌며 나오는 자막은 그 자리들을 모두 덮는 상자 하나로. 상품 자체에 인쇄된 글자(포장 상자 글씨 등)는 제외. 넉넉하게.",
    ),
  hook: z.array(z.string()).describe("영상 맨 위에 내내 떠 있는 제목 1~2줄. 한 줄 15자 이내. 원본 상단 제목이 있으면 그 내용을 한국 엄마 말투로 각색, 끝에 이모지 1개 가능"),
  subtitles: z
    .array(z.object({ start: z.number(), end: z.number(), text: z.string() }))
    .describe("장면 자막. 원본에 장면 자막이 있으면 같은 타이밍·같은 의미로 각색, 없으면 장면에 맞게 2~5개. 한 줄 18자 이내, 초 단위"),
  caption: z.string().describe("인스타그램 캡션(한국어). 첫 줄 후킹, 3~5줄, 마지막 줄은 댓글 키워드 안내 그대로"),
});
export type ShortformBox = z.infer<typeof Box>;
export type ShortformPlan = Omit<z.infer<typeof PlanSchema>, "boxes"> & { boxes: ShortformBox[]; cta: string };

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** 상자 다듬기 — 화면 밖으로 안 나가게, 조금 넉넉하게 */
function tidy(boxes: ShortformBox[]): ShortformBox[] {
  return boxes
    .map((b) => {
      const padX = 0.02;
      const padY = 0.012;
      const x = clamp(b.x - padX);
      const y = clamp(b.y - padY);
      return { ...b, x, y, w: clamp(b.x + b.w + padX) - x, h: clamp(b.y + b.h + padY) - y };
    })
    .filter((b) => b.w > 0.01 && b.h > 0.005 && b.w * b.h < 0.6)
    .slice(0, 12);
}

export async function makePlan(p: {
  frames: { t: number; dataUrl: string }[];
  caption: string;
  keyword: string;
  duration: number;
}): Promise<ShortformPlan> {
  const cta = `댓글에 '${p.keyword}' 남겨주세요`;
  const d = p.duration;
  if (isMockMode()) {
    return {
      boxes: [
        { x: 0.18, y: 0.12, w: 0.62, h: 0.08, kind: "title" },
        { x: 0.78, y: 0.045, w: 0.2, h: 0.04, kind: "watermark" },
        { x: 0.13, y: 0.735, w: 0.74, h: 0.06, kind: "subtitle" },
      ],
      hook: ["요즘 엄마들 사이에서", "난리 난 육아템 👶"],
      subtitles: [
        { start: 0.3, end: d * 0.35, text: "이거 하나면 외출 준비 끝" },
        { start: d * 0.35, end: Math.max(d * 0.35 + 1, d - 2.5), text: "아기도 엄마도 너무 편해요" },
      ],
      caption: `요즘 엄마들 사이에서 난리 난 육아템 👶\n\n${cta}`,
      cta,
    };
  }
  const content: ResponseInputContent[] = [
    {
      type: "input_text",
      text:
        `쇼핑 릴스 원본입니다. 길이 ${d.toFixed(1)}초. 아래 장면들은 순서대로이고 각 장면의 시간(초)을 적어 두었어요. 모든 장면은 같은 화면 크기(세로 영상)예요.\n` +
        `원본 캡션:\n${p.caption || "(없음)"}\n\n` +
        `댓글 키워드: ${p.keyword} — 캡션 마지막 줄은 정확히 "${cta}" 로 끝내세요.`,
    },
    ...p.frames.flatMap((f, i): ResponseInputContent[] => [
      { type: "input_text", text: `장면 ${i + 1} (${f.t.toFixed(1)}초)` },
      { type: "input_image", image_url: f.dataUrl, detail: "high" },
    ]),
  ];
  const res = await openai({ maxRetries: 1, timeout: 110_000 }).responses.parse({
    model: TEXT_MODEL,
    instructions:
      "당신은 한국 쿠팡파트너스 쇼핑 릴스 편집자입니다. 해외/타 계정 원본 릴스를 한국 엄마들이 보는 계정용으로 다시 편집합니다. " +
      "1) 원본에 편집으로 얹힌 글자·워터마크·아이디·로고·스티커의 위치를 정확히 찾으세요(가릴 곳). " +
      "2) 자막은 원본 화면 글자를 그대로 번역하지 말고 같은 의미·같은 흐름으로 자연스러운 한국어 구어체로 새로 쓰세요. " +
      "원본에 없는 효능·가격·과장 표현은 넣지 마세요. 마지막 2.5초는 댓글 안내가 따로 나오니 자막을 넣지 마세요.",
    input: [{ role: "user", content }],
    text: { format: zodTextFormat(PlanSchema, "shortform_plan") },
    reasoning: { effort: "low" },
    max_output_tokens: 6000,
    store: false,
  });
  const out = res.output_parsed;
  if (!out) throw new Error("대본을 만들지 못했어요.");
  const end = Math.max(1, d - 2.5);
  return {
    boxes: tidy(out.boxes),
    hook: out.hook.slice(0, 2),
    subtitles: out.subtitles
      .map((s) => ({ start: Math.max(0, s.start), end: Math.min(end, s.end), text: s.text }))
      .filter((s) => s.end > s.start && s.text.trim()),
    caption: out.caption,
    cta,
  };
}
