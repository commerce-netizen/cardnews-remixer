import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { UserFacingError } from "./errors";
import { IMAGE_MODEL, isMockMode, openai, TEXT_MODEL } from "./openai";

/**
 * 사람이 나오는 카드뉴스 — '한 게시물 = 한 사람'.
 * 1) 어느 장에 사람이 주인공으로 나오는지 한 번에 가린다 (classifyPeople)
 * 2) 원본 인물의 분위기(성별·나이대·머리·안경·옷)만 따서 **새로 지어낸 사람**의 정면 기준 사진을 한 장 만든다 (makePersona)
 * 3) 사람이 나오는 장은 전부 이 기준 사진을 같이 넣어서 만든다 → 얼굴이 보이고, 장마다 같은 사람
 * 원본 인물(실존 인물일 수 있음)의 얼굴은 절대 따라 하지 않는다.
 */

const PeopleSchema = z.object({
  slides: z.array(z.object({ index: z.number().describe("1부터 시작하는 장 번호"), person: z.boolean() })),
});

/** 장마다 '사람이 사진의 주인공인지' (사진이 없는 장은 false) */
export async function classifyPeople(images: (string | null)[]): Promise<boolean[]> {
  const out = images.map(() => false);
  const list = images.map((img, i) => ({ img, i })).filter((x): x is { img: string; i: number } => !!x.img);
  if (!list.length || isMockMode()) return out;
  const client = openai({ maxRetries: 1, timeout: 60_000 });
  const res = await client.responses
    .parse({
      model: TEXT_MODEL,
      instructions:
        "These are the slides of one Instagram card-news post, in order. Ignore overlaid text. " +
        "For each slide, answer whether a human person (face, head or upper body — even seen from behind) is a main subject of the photo. " +
        "Tiny people far away in a crowd do not count. Hands only (e.g. cooking) do not count.",
      input: [
        {
          role: "user",
          content: list.flatMap(({ img, i }) => [
            { type: "input_text" as const, text: `[${i + 1}장]` },
            { type: "input_image" as const, image_url: img, detail: "low" as const },
          ]),
        },
      ],
      text: { format: zodTextFormat(PeopleSchema, "people") },
      reasoning: { effort: "low" },
      max_output_tokens: 2000,
      store: false,
    })
    .catch((e) => {
      if (e instanceof OpenAI.APIError) throw e;
      console.error("[persona] 사람 판별 실패", e);
      return null;
    });
  for (const s of res?.output_parsed?.slides ?? []) if (s.index >= 1 && s.index <= out.length) out[s.index - 1] = s.person;
  return out;
}

const LookSchema = z.object({
  gender: z.string().describe("woman / man"),
  age: z.string().describe("approximate age range, e.g. 'early 40s'"),
  ethnicity: z.string().describe("e.g. Korean / East Asian"),
  hair: z.string().describe("hairstyle and color"),
  eyewear: z.string().describe("glasses description, or 'none'"),
  outfit: z.string().describe("clothes, colors, accessories"),
  vibe: z.string().describe("overall impression / profession feel, short"),
  photo_look: z.string().describe("lighting, color tone, mood of the photos (short)"),
});

/** 원본 인물 분위기만 딴 '새 인물' 정면 기준 사진 (JPEG data URL) */
export async function makePersona(images: string[]): Promise<string> {
  if (!images.length) throw new UserFacingError("사람이 나오는 사진이 없어요.");
  if (isMockMode()) return mockPortrait();
  const client = openai({ maxRetries: 0, timeout: 150_000 });
  const a = await client.responses.parse({
    model: TEXT_MODEL,
    instructions:
      "Describe the main person in these card-news photos (it is the same person across slides) so a NEW, fictional look-alike-in-style " +
      "(not the same face) can be cast: gender, age range, hair, eyewear, outfit, overall vibe. Ignore overlaid text. Plain factual English.",
    input: [{ role: "user", content: images.slice(0, 3).map((img) => ({ type: "input_image" as const, image_url: img, detail: "low" as const })) }],
    text: { format: zodTextFormat(LookSchema, "person_look") },
    reasoning: { effort: "low" },
    max_output_tokens: 2000,
    store: false,
  });
  const l = a.output_parsed;
  if (!l) throw new UserFacingError("인물 정보를 읽지 못했어요.");
  const res = await client.images.generate({
    model: IMAGE_MODEL,
    n: 1,
    size: "1024x1536",
    quality: "medium",
    output_format: "jpeg",
    output_compression: 90,
    prompt: [
      "A realistic photo of ONE fictional person, front view, facing the camera, face fully visible and in sharp focus, upper body, neutral expression.",
      `${l.ethnicity} ${l.gender}, ${l.age}. Hair: ${l.hair}. Eyewear: ${l.eyewear}. Outfit: ${l.outfit}. Vibe: ${l.vibe}.`,
      `Plain softly lit background. Lighting and color tone: ${l.photo_look}.`,
      "This is an invented person — do not resemble any real celebrity, politician or public figure.",
      "Ordinary real-camera look, natural skin texture, no beauty retouching, no text, no logos.",
    ].join("\n"),
  });
  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new UserFacingError("인물 기준 사진을 만들지 못했어요.");
  return `data:image/jpeg;base64,${b64}`;
}

/** 사람이 나오는 장: 기준 인물(1번 사진)을 원본 장면(2번 사진)의 주제·분위기에 넣는다 */
export function personPrompt() {
  return [
    "Image 1 is the MODEL (the person to use). Image 2 is the original card-news slide (scene reference only).",
    "Create a NEW realistic photo of the same scene / topic / mood / color tone as image 2, with the person from image 1 in it.",
    "",
    "THE PERSON (most important):",
    "- It must be exactly the person from image 1: same face, same facial features, same hairstyle, same glasses, same outfit.",
    "- Shown from the FRONT (or a slight three-quarter front view), facing the camera.",
    "- The face is clearly visible, well lit and in focus. NOT from behind, NOT a silhouette, NOT blurred, NOT cropped out, NOT hidden.",
    "- Do NOT copy the face of the person in image 2 — only the pose idea, setting and mood.",
    "",
    "THE SCENE: same kind of place and props as image 2 (e.g. podium with microphones, office desk, flag), but a different camera angle and framing.",
    "",
    "PHOTOREALISM: an ordinary real photo, natural skin texture and lighting, not AI-looking, no beauty retouching.",
    "",
    "REMOVE ALL TEXT AND OVERLAYS from image 2: titles, captions, text boxes, gradient bands, watermarks, the \"[광고]\" label, logos.",
    "The output has no letters, numbers or logos anywhere. Do not add any text.",
    "1번 사진의 인물(얼굴·머리·안경·옷 그대로)을 정면으로, 얼굴이 또렷이 보이게. 뒷모습·실루엣 금지. 2번 사진 인물의 얼굴은 따라 하지 말 것.",
  ].join("\n");
}

function mockPortrait(): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1536"><rect width="100%" height="100%" fill="#cfd6e2"/>' +
    '<circle cx="512" cy="560" r="200" fill="#e9c7a8"/><rect x="262" y="820" width="500" height="716" rx="120" fill="#4a5568"/></svg>';
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
