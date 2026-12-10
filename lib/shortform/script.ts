import { zodTextFormat } from "openai/helpers/zod";
import type { ResponseInputContent } from "openai/resources/responses/responses";
import { z } from "zod";
import { TEXT_MODEL, isMockMode, openai } from "@/lib/openai";

/**
 * 숏폼 대본 — 원본 장면들(원본 자막 자리에 빨간 테두리·번호)과 캡션을 보고
 * 원본 자막 흐름을 한국어 자막(상단 제목 + 장면 자막)과 캡션으로 새로 각색한다.
 * 글자 위치는 브라우저가 픽셀로 이미 찾았고, 새 자막은 그 자리에 배경 상자로 덮어 얹는다.
 * 댓글 키워드와 마지막 CTA 는 사용자가 넣은 그대로.
 */
const PlanSchema = z.object({
  hook: z.array(z.string()).describe("영상 맨 위 제목 1~2줄. 한 줄 14자 이내. 원본에 내내 떠 있는 제목이 있으면 그 내용을 한국 엄마 말투로 각색, 끝에 이모지 1개 가능"),
  subtitles: z
    .array(z.object({ start: z.number(), end: z.number(), text: z.string() }))
    .describe("장면 자막(초 단위). 원본 자막이 바뀌는 시점에 맞춰 같은 의미로 각색. 원본 자막이 없으면 장면에 맞게 2~5개. 한 줄 16자 이내, 최대 2줄 분량"),
  caption: z.string().describe("인스타그램 캡션(한국어). 첫 줄 후킹, 3~5줄, 마지막 줄은 댓글 키워드 안내 그대로"),
});
export type ShortformPlan = z.infer<typeof PlanSchema> & { cta: string };

export type SlotInfo = { start: number; end: number; y: number };

export async function makePlan(p: {
  frames: { t: number; dataUrl: string }[];
  caption: string;
  keyword: string;
  duration: number;
  slots: SlotInfo[];
}): Promise<ShortformPlan> {
  const cta = `댓글에 '${p.keyword}' 남겨주세요`;
  const d = p.duration;
  const end = Math.max(1, d - 2.5);
  if (isMockMode()) {
    return {
      hook: ["요즘 엄마들 사이에서", "난리 난 육아템 👶"],
      subtitles: [
        { start: 0, end: d * 0.4, text: "이거 하나면 외출 준비 끝" },
        { start: d * 0.4, end, text: "아기도 엄마도 너무 편해요" },
      ],
      caption: `요즘 엄마들 사이에서 난리 난 육아템 👶\n\n${cta}`,
      cta,
    };
  }
  const slotText = p.slots.length
    ? p.slots.map((s, i) => `${i + 1}) 화면 위에서 ${Math.round(s.y * 100)}% 높이, ${s.start.toFixed(1)}~${s.end.toFixed(1)}초`).join("\n")
    : "(찾은 원본 자막 없음)";
  const content: ResponseInputContent[] = [
    {
      type: "input_text",
      text:
        `쇼핑 릴스 원본입니다. 길이 ${d.toFixed(1)}초. 장면마다 시간(초)을 적었고, 원본 자막이 있는 자리는 빨간 테두리로 표시했어요.\n` +
        `원본 자막 자리:\n${slotText}\n\n` +
        `원본 캡션:\n${p.caption || "(없음)"}\n\n` +
        `댓글 키워드: ${p.keyword} — 캡션 마지막 줄은 정확히 "${cta}" 로 끝내세요.`,
    },
    ...p.frames.flatMap((f): ResponseInputContent[] => [
      { type: "input_text", text: `${f.t.toFixed(1)}초` },
      { type: "input_image", image_url: f.dataUrl, detail: "low" },
    ]),
  ];
  const res = await openai({ maxRetries: 1, timeout: 110_000 }).responses.parse({
    model: TEXT_MODEL,
    instructions:
      "당신은 한국 쿠팡파트너스 쇼핑 릴스 편집자입니다. 원본 릴스를 한국 엄마들이 보는 계정용으로 다시 편집합니다. " +
      "빨간 테두리 안 원본 글자를 읽고, 그대로 베끼지 말고 같은 의미·같은 흐름으로 자연스러운 한국어 구어체로 새로 쓰세요. " +
      "원본 자막이 바뀌는 시간에 맞춰 새 자막도 바뀌게 하세요. 원본에 없는 효능·가격·과장 표현은 넣지 마세요. " +
      "마지막 2.5초는 댓글 안내가 따로 나오니 자막을 넣지 마세요.",
    input: [{ role: "user", content }],
    text: { format: zodTextFormat(PlanSchema, "shortform_plan") },
    reasoning: { effort: "low" },
    max_output_tokens: 5000,
    store: false,
  });
  const out = res.output_parsed;
  if (!out) throw new Error("대본을 만들지 못했어요.");
  return {
    hook: out.hook.slice(0, 2),
    subtitles: out.subtitles
      .map((s) => ({ start: Math.max(0, s.start), end: Math.min(end, s.end), text: s.text }))
      .filter((s) => s.end > s.start && s.text.trim()),
    caption: out.caption,
    cta,
  };
}
