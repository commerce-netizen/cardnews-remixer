import { zodTextFormat } from "openai/helpers/zod";
import type { ResponseInputContent } from "openai/resources/responses/responses";
import { z } from "zod";
import { TEXT_MODEL, isMockMode, openai } from "@/lib/openai";

/**
 * 숏폼 대본 — 원본 영상 장면 몇 장(시간 표시)과 캡션을 보고
 *  1) 화면에 적힌 원본 자막을 읽어 한국어 자막(상단 제목 + 장면 자막)으로 각색
 *  2) 사람·배경을 한국적으로 바꿀 '기준 장면'을 고르고 장면별 바꿀 내용을 영어로 적는다
 * 댓글 키워드와 마지막 CTA 는 사용자가 넣은 그대로 쓴다 (AI가 바꾸지 않음).
 */
const PlanSchema = z.object({
  hook: z.array(z.string()).describe("영상 맨 위에 내내 떠 있는 제목 1~2줄. 한 줄 15자 이내. 원본 상단 제목이 있으면 그 내용을 한국 엄마 말투로 각색, 끝에 이모지 1개 가능"),
  subtitles: z
    .array(z.object({ start: z.number(), end: z.number(), text: z.string() }))
    .describe("장면 자막. 원본에 장면 자막이 있으면 같은 타이밍·같은 의미로 각색, 없으면 장면에 맞게 2~4개. 한 줄 18자 이내, 초 단위"),
  keyFrames: z
    .array(z.object({ index: z.number().int(), change: z.string() }))
    .describe("사람·배경을 바꿀 기준 장면(받은 장면 번호, 0부터). 서로 다른 장면·인물이면 최대 3개, 같은 사람이 이어지면 1개. change = 그 장면에서 바꿀 내용(영어)"),
  people: z.string().describe("영상 속 인물 설명(영어, 예: a mother in her early 30s holding a newborn). 한국인으로 바꿀 때 쓴다"),
  product: z.string().describe("영상이 파는 상품을 정확히(영어, 색·모양 포함). 이건 절대 바꾸지 않는다"),
  caption: z.string().describe("인스타그램 캡션(한국어). 첫 줄 후킹, 3~5줄, 마지막 줄은 댓글 키워드 안내 그대로"),
});
export type ShortformPlan = z.infer<typeof PlanSchema> & { cta: string };

export async function makePlan(p: {
  frames: { t: number; dataUrl: string }[];
  caption: string;
  keyword: string;
  duration: number;
}): Promise<ShortformPlan> {
  const cta = `댓글에 '${p.keyword}' 남겨주세요`;
  if (isMockMode()) {
    const d = p.duration;
    return {
      hook: ["요즘 엄마들 사이에서", "난리 난 육아템 👶"],
      subtitles: [
        { start: 0.3, end: d * 0.35, text: "이거 하나면 외출 준비 끝" },
        { start: d * 0.35, end: Math.max(d * 0.35 + 1, d - 2), text: "아기도 엄마도 너무 편해요" },
      ],
      keyFrames: [{ index: 0, change: "" }, { index: Math.min(4, p.frames.length - 1), change: "" }],
      people: "a young mother holding a baby",
      product: "the product shown",
      caption: `요즘 엄마들 사이에서 난리 난 육아템 👶\n\n${cta}`,
      cta,
    };
  }
  const content: ResponseInputContent[] = [
    {
      type: "input_text",
      text:
        `쇼핑 릴스 원본입니다. 길이 ${p.duration.toFixed(1)}초. 아래 장면들은 순서대로 0번부터이고 각 장면의 시간(초)을 적어 두었어요.\n` +
        `원본 캡션:\n${p.caption || "(없음)"}\n\n` +
        `댓글 키워드: ${p.keyword} — 캡션 마지막 줄은 정확히 "${cta}" 로 끝내세요.`,
    },
    ...p.frames.flatMap((f, i): ResponseInputContent[] => [
      { type: "input_text", text: `장면 ${i} (${f.t.toFixed(1)}초)` },
      { type: "input_image", image_url: f.dataUrl, detail: "low" },
    ]),
  ];
  const res = await openai({ maxRetries: 1, timeout: 100_000 }).responses.parse({
    model: TEXT_MODEL,
    instructions:
      "당신은 한국 쿠팡파트너스 쇼핑 릴스 편집자입니다. 해외 원본 릴스를 한국 엄마들이 보는 계정용으로 각색합니다. " +
      "자막은 원본 화면 글자를 그대로 번역하지 말고 같은 의미·같은 흐름으로 자연스러운 한국어 구어체로 바꾸세요. " +
      "원본에 없는 효능·가격·과장 표현은 넣지 마세요. 마지막 2초는 댓글 안내가 따로 나오니 자막을 넣지 마세요. " +
      "keyFrames 는 사람 얼굴과 상품이 잘 보이는 장면을 고르세요.",
    input: [{ role: "user", content }],
    text: { format: zodTextFormat(PlanSchema, "shortform_plan") },
    reasoning: { effort: "low" },
    max_output_tokens: 6000,
    store: false,
  });
  const out = res.output_parsed;
  if (!out) throw new Error("대본을 만들지 못했어요.");
  const n = p.frames.length;
  const keyFrames = out.keyFrames.filter((k) => k.index >= 0 && k.index < n).slice(0, 3);
  const end = Math.max(1, p.duration - 2);
  return {
    ...out,
    hook: out.hook.slice(0, 2),
    keyFrames: keyFrames.length ? keyFrames : [{ index: 0, change: "" }],
    subtitles: out.subtitles
      .map((s) => ({ start: Math.max(0, s.start), end: Math.min(end, s.end), text: s.text }))
      .filter((s) => s.end > s.start && s.text.trim()),
    cta,
  };
}

