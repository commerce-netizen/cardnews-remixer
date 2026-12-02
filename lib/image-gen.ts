import OpenAI, { toFile } from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import sharp from "sharp";
import { z } from "zod";
import { UserFacingError } from "./errors";
import { IMAGE_MODEL, isMockMode, openai, TEXT_MODEL } from "./openai";

/** 'AI 새 사진' 기능 스위치. 기본 켜짐, NEXT_PUBLIC_ENABLE_IMAGE_GEN=0 이면 끔 */
export const isImageGenEnabled = () => process.env.NEXT_PUBLIC_ENABLE_IMAGE_GEN !== "0";

/**
 * 만드는 방식 — 목표: '원본 색감·음식은 그대로, 구도만 다른, 글자 없는 사진'
 *   edit (기본): 원본 사진을 편집 모델에 직접 넣는다. 음식 질감·색감이 원본 그대로 남는다.
 *                편집 모델은 입력 구도에 끌려가는 성질이 있어서, 넣기 전에 사진을 뒤집고·확대해
 *                구도를 미리 바꿔 두고(reframe), 결과 색감은 원본 색감에 다시 맞춘다(matchColors).
 *   describe:    원본을 글로만 분석해서 같은 요리를 새로 그린다. 구도는 확 달라지지만
 *                원본을 안 보고 그리므로 색감·음식이 달라져 덜 맛있어 보인다(사용자 피드백). 예비용.
 */
const MODE: "describe" | "edit" = process.env.OPENAI_IMAGE_MODE === "describe" ? "describe" : "edit";

type Quality = "low" | "medium" | "high";
// low 는 음식 질감이 뭉개져 덜 맛있어 보여서 기본 medium
const QUALITY: Quality = (["low", "medium", "high"] as const).find((q) => q === process.env.OPENAI_IMAGE_QUALITY) ?? "medium";

/**
 * 출력 크기: 카드뉴스는 1080×1350(4:5).
 * gpt-image-2.5 계열은 임의 크기(가로·세로 16의 배수)를 받으므로 정확히 4:5인 1088×1360으로 만들고,
 * 그 외 모델은 표준 세로 크기 1024×1536으로 만든다. 어느 쪽이든 브라우저에서 1080×1350으로 꽉 차게 잘라 쓴다.
 */
const SIZE = /^gpt-image-2\.5/.test(IMAGE_MODEL) ? "1088x1360" : "1024x1536";

/** 사실감 — 미화·보정 없이 실제로 찍은 사진처럼 (AI 티 금지) */
const REALISM_RULE = [
  "PHOTOREALISM: it must look like an ordinary real photo actually taken with a camera or phone — not AI-generated.",
  "Do NOT beautify, enhance, idealize or stylize the food. Do not make it look better or more attractive than the original.",
  "Keep the original photo's real textures, imperfections, natural lighting, color tone, white balance, sharpness, grain and overall mood.",
  "Avoid anything that looks AI-made: no over-smooth or plastic surfaces, no overly perfect or symmetric arrangements,",
  "no glossy CGI look, no added dramatic lighting, no exaggerated colors or saturation, no artificial blur or bokeh effects.",
  "실제로 찍은 사진처럼 자연스럽고 사실적으로(photorealistic). AI로 생성한 티가 안 나게, 과하게 완벽하거나 매끈하게 스타일라이즈하지 말 것.",
  "음식을 예쁘게 꾸미거나 과장하지 말고, 원본 사진의 사실적인 질감·분위기를 그대로 유지할 것.",
].join("\n");

/**
 * 구도 — 카드뉴스 사진이라 음식이 화면을 꽉 채워야 한다. 이건 변화 축이 아니라 **고정 제약**이다.
 * (이걸 안 박아 두면 그릇이 작게, 한쪽으로 치우쳐 나오고 테이블만 넓게 보인다. 실측 확인)
 */
const FRAMING_RULE = [
  "FRAMING (do not deviate): this is a vertical 4:5 food card. The food MUST FILL THE FRAME.",
  "The dish is centered and takes up at least 85% of the image, cropped in close —",
  "it is fine and expected that the rim of the plate or pan is cut off by the frame edges.",
  "NEVER show large empty areas of table, floor, chairs, walls or background.",
  "NEVER place the dish small, far away, or off to one side of the frame.",
  "음식이 화면을 꽉 채우게, 한가운데에 크게. 접시·팬 테두리는 잘려도 된다.",
  "테이블·바닥·배경이 넓게 보이면 안 되고, 음식이 작게 한쪽에 치우쳐도 안 된다.",
].join("\n");

/** 글자·그래픽 제거 — 원본 카드뉴스엔 자막·박스·그라데이션·워터마크가 박혀 있어도 결과엔 하나도 없어야 한다 */
const CLEAN_RULE = [
  "REMOVE ALL TEXT AND GRAPHIC OVERLAYS: the input card-news photo has things burned into it —",
  "titles, captions, subtitles, a semi-transparent text box, a dark gradient band at the bottom, watermarks",
  '(e.g. "맛집도둑"), the "[광고]" ad label, logos, stickers, frames, borders. Remove every one of them completely.',
  "Where they covered the photo, show the real food, dish and table naturally as if nothing was ever there.",
  "The output must be a clean full-bleed photo with no letters, no numbers, no Korean or English characters, no captions,",
  "no text boxes, no translucent panels, no gradient bars, no watermarks, no labels, no logos, no borders. Do not add any new text.",
  "원본 사진에 박혀 있는 모든 텍스트·자막·워터마크·[광고] 라벨·하단 그라데이션·반투명 텍스트박스를 완전히 제거하고,",
  "글자나 그래픽 오버레이가 하나도 없는 깨끗한 사진만 만들어라.",
].join("\n");

/*
 * 바꾸는 축을 넷으로 나눠 각각 따로 뽑는다 (앵글 / 얼마나 가까이 / 무엇이 가운데 / 재료 배치).
 * 하나만 바꾸면 원본과 너무 비슷해 보여서, 매번 네 축을 모두 바꾼다.
 * 단 **구도 제약(음식이 화면을 꽉 채우고 가운데)은 절대 건드리지 않는다** — 카드뉴스 사진이기 때문.
 */
const ANGLES = {
  "top-down": "straight top-down (90°), looking right down into the dish",
  "45-degree": "a 45° three-quarter view, as a diner sitting at the table would shoot it",
  "eye-level": "a low, almost table-height view looking into the food",
  "close-up": "a very tight close-up from slightly above, right next to the food",
} as const;
type Angle = keyof typeof ANGLES;
const ANGLE_KEYS = Object.keys(ANGLES) as Angle[];

/** 전부 '가까이' 쪽 선택지다. 멀리 빼는 선택지는 없다 */
const CLOSENESS = [
  "extremely tight: just a few pieces of the food fill the entire frame, edge to edge",
  "tight: the dish fills the frame and its rim is cropped off on at least two sides",
  "close: the dish fills almost the whole frame, only a sliver of table visible at one edge",
];
/** 무엇을 한가운데 둘지 — 위치가 아니라 '주인공'만 바꾼다 (항상 가운데) */
const HEROES = [
  "center one whole piece of the food, with the rest packed tightly around it",
  "center a piece being lifted by chopsticks or a spoon, filling the middle of the frame",
  "center the part where the sauce or seasoning sits thickest",
  "center a cross-section / torn piece so the inside texture shows",
];
const ARRANGEMENTS = [
  "rearrange where each ingredient sits — the ones at the front move to the back and vice versa",
  "rotate the whole dish so a different ingredient faces the camera, and let the pieces overlap differently",
  "pile the food less neatly — more mixed and tumbled, the way it looks after being served and stirred",
  "spread the pieces differently so a different part of the dish is the most visible",
];
/** 배경은 거의 안 보이지만, 조금 보이는 부분만 바꾼다 */
const SETTINGS = [
  "an ordinary restaurant table, barely visible at one edge",
  "a plain wooden table, only a narrow strip showing",
  "a simple home dining table, mostly hidden behind the food",
  "a stainless steel table edge, just a sliver in one corner",
];

const pick = <T,>(arr: readonly T[]) => arr[Math.floor(Math.random() * arr.length)];

type Variation = { angle: string; closeness: string; hero: string; arrangement: string; setting: string };

/** 원본 앵글은 빼고 네 축을 각각 무작위로 — 누를 때마다 확실히 다른 사진 */
function pickVariation(originalAngle?: Angle): Variation {
  const keys = ANGLE_KEYS.filter((k) => k !== originalAngle);
  return {
    angle: ANGLES[pick(keys.length ? keys : ANGLE_KEYS)],
    closeness: pick(CLOSENESS),
    hero: pick(HEROES),
    arrangement: pick(ARRANGEMENTS),
    setting: pick(SETTINGS),
  };
}

/** 네 축을 모두 바꾸라는 지시 (편집·생성 양쪽이 같이 쓴다) */
function changeRules(v: Variation): string {
  return [
    `- Camera angle: ${v.angle}. This must be clearly different from the input's angle.`,
    `- How close: ${v.closeness}.`,
    `- What is in the center: ${v.hero}.`,
    `- Arrangement of the food: ${v.arrangement}.`,
    `- The little background that shows: ${v.setting}.`,
  ].join("\n");
}

/** 편집 방식에서 바꾸는 것: 구도만. 앵글은 살짝, 배치·가운데 오는 것만 */
const EDIT_CHANGES = [
  "slightly turn the camera — shoot from a little more to the side or a little higher than the input",
  "rotate the dish a bit so a different side of the food faces the camera",
  "move a few pieces of the food so they sit and overlap in a different arrangement",
  "put a different part of the food in the middle of the frame",
];

/** 편집 방식 프롬프트: 음식·색감은 픽셀 수준으로 그대로, 구도·배치만 바꾼다 */
function editPrompt() {
  const changes = [...EDIT_CHANGES].sort(() => Math.random() - 0.5).slice(0, 2);
  return [
    "Edit this food photo. CHANGE ONLY THE COMPOSITION. Everything else must stay exactly as in the input.",
    "",
    "KEEP EXACTLY THE SAME (most important):",
    "- the exact same food: same ingredients, same pieces, same sauce, same doneness, same surface texture and shine",
    "- the exact same colors: same hue, saturation, brightness, contrast, white balance and color temperature as the input",
    "- the same plate / pan / cookware and the same lighting",
    "Do not re-cook, re-color, brighten, darken, desaturate, recolor or restyle the food. It must look just as appetizing as the input.",
    "",
    "CHANGE ONLY:",
    ...changes.map((c) => `- ${c}`),
    "",
    "원본 음식과 색감(채도·밝기·색온도)은 그대로 두고, 구도·배치만 바꿔라. 음식을 다시 그리거나 색을 바꾸지 마라.",
    "",
    "If the input is a multi-panel collage (for example a 2x2 grid of cooking steps), keep that same grid layout.",
    "",
    FRAMING_RULE,
    "",
    CLEAN_RULE,
  ].join("\n");
}

const AnalysisSchema = z.object({
  dish_name_ko: z.string().describe("요리 이름 (한글)"),
  dish_name_en: z.string().describe("dish name in English"),
  dish_description_en: z
    .string()
    .describe("plain, factual English description of the food only: components, ingredients, sauce, cookware. Ignore any text/overlays."),
  key_ingredients_en: z.array(z.string()).describe("visible key ingredients that must stay, in English"),
  photo_look_en: z
    .string()
    .describe("how the photo itself looks: lighting, color tone, sharpness, phone-or-camera feel, mood (English, short, factual)"),
  original_angle: z.enum(["top-down", "45-degree", "eye-level", "close-up"]).describe("camera angle of the reference photo"),
  original_background_en: z.string().describe("background/surface/setting of the reference (English, short)"),
  is_collage: z.boolean().describe("여러 장을 한 장에 붙인 사진인지 (예: 조리 과정 2x2 그리드)"),
  collage_layout_en: z
    .string()
    .describe("collage일 때만: layout and what each panel shows (English, short). 아니면 빈 문자열"),
});
type Analysis = z.infer<typeof AnalysisSchema>;

const ANALYZE_INSTRUCTIONS = `You analyze a food photo taken from a Korean Instagram card-news post, so an image model can re-take the same dish realistically.
Describe only the real scene, plainly and factually — no praise or marketing words. Completely ignore anything overlaid on the photo:
titles, captions, text boxes, gradients, watermarks, "[광고]" labels.`;

async function analyze(client: OpenAI, image: string): Promise<Analysis | null> {
  const res = await client.responses
    .parse({
      model: TEXT_MODEL,
      instructions: ANALYZE_INSTRUCTIONS,
      input: [
        {
          role: "user",
          content: [
            { type: "input_image", image_url: image, detail: "low" },
            { type: "input_text", text: "Analyze this photo." },
          ],
        },
      ],
      text: { format: zodTextFormat(AnalysisSchema, "food_photo_analysis") },
      reasoning: { effort: "low" },
      max_output_tokens: 3000,
      store: false,
    })
    .catch((e) => {
      if (e instanceof OpenAI.APIError) throw e; // 한도·키 문제는 그대로 알림
      console.error("[image-gen] 분석 응답 해석 실패", e);
      return null;
    });
  if (!res || res.status === "incomplete") return null;
  return res.output_parsed;
}

/** 분석 결과로 '같은 요리를 다시 찍은 사실적인 사진' 프롬프트 */
function describedPrompt(a: Analysis, v: Variation) {
  return [
    "A realistic, unedited-looking photo of a real dish, vertical 4:5.",
    `Dish: ${a.dish_name_en} (${a.dish_name_ko}). ${a.dish_description_en}`,
    `Same ingredients, clearly visible: ${a.key_ingredients_en.join(", ")}. Do not add unrelated foods.`,
    `Photo look to match (keep it the same): ${a.photo_look_en}.`,
    "",
    "Shoot it clearly differently from the reference — all of these:",
    changeRules(v),
    `(The reference was ${a.original_angle} on ${a.original_background_en} — do not reuse that angle or background.)`,
    "같은 요리·같은 재료는 유지하고, 앵글·거리·가운데 오는 것·재료 배치는 한눈에 다르게 바꿔라.",
    a.is_collage ? `Keep the same multi-panel layout: ${a.collage_layout_en}. Change each panel's shot, not the layout.` : "",
    "",
    FRAMING_RULE,
    "",
    REALISM_RULE,
    "",
    CLEAN_RULE,
  ].join("\n");
}

/** 원본 사진이 없을 때(글만 있는 장) 글 내용으로 만드는 프롬프트 */
function textPrompt(topic: string) {
  return [
    "A realistic, unedited-looking everyday photo of the food described below, vertical 4:5, as if taken with a phone at a restaurant.",
    `Subject (Korean description, do NOT write it in the image): ${topic.slice(0, 300)}`,
    `Setting: ${pick(SETTINGS)}.`,
    "",
    FRAMING_RULE,
    "",
    REALISM_RULE,
    "",
    CLEAN_RULE,
  ].join("\n");
}

/**
 * 음식 사진인지 먼저 가린다 — 음식은 '원본 음식·색감 그대로, 구도만' (input_fidelity high),
 * 그 외(정치·시사·패션·뷰티·매거진·정보…)는 '같은 주제의 새 사진' (원본을 베끼지 않게 fidelity 끔, 실존 인물 얼굴 재현 금지).
 */
const KindSchema = z.object({
  food: z.boolean().describe("사진의 주인공이 음식·요리·식재료인지"),
  person: z.boolean().describe("사람(얼굴·상반신·전신, 뒷모습 포함, 얼굴 일부 클로즈업 포함)이 사진의 주인공인지. 손만 나오면 false"),
  brand: z.boolean().describe("제품 포장·라벨의 제품명/상표, 가게 간판·상호처럼 사진에 원래 찍힌(덧씌운 게 아닌) 글자가 보이는지"),
  overlays: z
    .array(
      z.object({
        x: z.number().describe("왼쪽 끝, 사진 너비 대비 0~1"),
        y: z.number().describe("위쪽 끝, 사진 높이 대비 0~1"),
        w: z.number().describe("너비 0~1"),
        h: z.number().describe("높이 0~1"),
      }),
    )
    .describe("사진 위에 나중에 덧씌운 글자·자막·글상자·워터마크·[광고] 라벨·'참고용' 문구·스티커 영역 전부. 넉넉하게. 제품·포장·간판에 원래 인쇄된 글자는 넣지 않는다"),
});
type Kind = z.infer<typeof KindSchema>;

async function photoKind(client: OpenAI, image: string, retry = 1): Promise<Kind | null> {
  const res = await client.responses
    .parse({
      model: TEXT_MODEL,
      instructions:
        "Look at this Instagram card-news slide. (1) Is the main subject food, a dish or cooking ingredients? " +
        "(2) Is a person (face / upper body / full body, even from behind, or a close-up of part of a face) the main subject? " +
        "(2b) Is there real printed text that belongs to the photo itself — a product's package/label/brand name, a store sign or shop name? " +
        "(3) List the bounding boxes of EVERYTHING overlaid on top of the photo: titles, captions, white or translucent text boxes, " +
        "small labels in the corners like \"[광고]\" or \"이 이미지는 참고용입니다\", watermarks, handles, emoji stickers. " +
        "Boxes are fractions of the image size (0~1). Make each box generous so it fully covers the overlay. " +
        "Do NOT include text that is physically printed on products, packaging or signs — that is part of the photo and must stay.",
      input: [{ role: "user", content: [{ type: "input_image", image_url: image, detail: "low" }] }],
      text: { format: zodTextFormat(KindSchema, "photo_kind") },
      reasoning: { effort: "low" },
      // 글자 영역 좌표까지 받으므로 넉넉하게 (1000이면 잘려서 판별 실패 → 인물 사진이 새로 그려지던 원인)
      max_output_tokens: 6000,
      store: false,
    })
    .catch((e) => {
      if (e instanceof OpenAI.APIError) throw e;
      console.error("[image-gen] 종류 판별 실패", e);
      return null;
    });
  const kind = res && res.status !== "incomplete" ? res.output_parsed : null;
  if (!kind && retry > 0) return photoKind(client, image, retry - 1);
  return kind;
}

const OverlaySchema = z.object({
  boxes: z.array(
    z.object({
      what: z.string().describe("무엇인지 짧게: 글상자, 자막, 워터마크, 계정명, 라벨, 스티커 등"),
      x1: z.number().int().describe("왼쪽 끝, 0~1000"),
      y1: z.number().int().describe("위쪽 끝, 0~1000"),
      x2: z.number().int().describe("오른쪽 끝, 0~1000"),
      y2: z.number().int().describe("아래쪽 끝, 0~1000"),
    }),
  ),
});

/**
 * 인물 장 전용 — 사진 위에 덧씌운 것들의 위치를 **고해상도로** 정확히 찾는다.
 * (종류 판별은 저해상도라 위치가 부정확: 글상자가 반만 지워지고 흐린 워터마크는 못 찾던 원인)
 * check=true 면 지운 결과에 남은 것만 찾는다. 실패하면 null.
 */
async function findOverlays(client: OpenAI, image: string, check = false): Promise<Box[] | null> {
  const res = await client.responses
    .parse({
      model: TEXT_MODEL,
      instructions: [
        check
          ? "This photo was supposed to have ALL overlaid text removed. Find anything overlaid that is STILL visible, even partially or faintly (leftover letters, half-erased text boxes, faint watermarks). If nothing is left, return an empty list."
          : "Find EVERYTHING that was overlaid on top of this photo after it was taken.",
        "Overlays include: titles and captions, white/black/colored or translucent text boxes (box the WHOLE box from its left edge to its right edge, including every line of text in it),",
        "highlighted text, subtitles, corner labels like [광고] or '이 이미지는 참고용입니다', account names/handles,",
        "LARGE SEMI-TRANSPARENT WATERMARKS written faintly across the picture (often over the person's body or the background — look carefully, they can be very faint), logos added on top, emoji and stickers.",
        "Do NOT include text physically printed on clothing, products, packaging or real signs in the scene.",
        "Coordinates are integers 0~1000 relative to the image width/height. Make every box generous: it must fully contain the overlay with some margin.",
      ].join("\n"),
      input: [{ role: "user", content: [{ type: "input_image", image_url: image, detail: "high" }] }],
      text: { format: zodTextFormat(OverlaySchema, "overlays") },
      reasoning: { effort: "low" },
      max_output_tokens: 6000,
      store: false,
    })
    .catch((e) => {
      if (e instanceof OpenAI.APIError && (e.status === 401 || e.status === 402)) throw e;
      console.error("[image-gen] 글자 위치 찾기 실패", e);
      return null;
    });
  const out = res && res.status !== "incomplete" ? res.output_parsed : null;
  if (!out) return null;
  const c = (n: number) => Math.min(1, Math.max(0, n / 1000));
  return out.boxes
    .map((b) => ({ x: c(Math.min(b.x1, b.x2)), y: c(Math.min(b.y1, b.y2)), w: c(Math.abs(b.x2 - b.x1)), h: c(Math.abs(b.y2 - b.y1)) }))
    .filter((b) => b.w > 0.005 && b.h > 0.005 && b.w * b.h < 0.6);
}

/** 음식이 아닌 카드뉴스 사진: 같은 주제·분위기의 새 사진 (글자 제거, 실존 인물·로고 재현 금지) */
function generalPrompt() {
  return [
    "Create a NEW photo based on this Instagram card-news slide. It must not be a copy of the input.",
    "",
    "KEEP: the same topic and subject matter, the same mood, color palette, lighting style and overall look,",
    "so it fits the same card-news post.",
    "",
    "CHANGE CLEARLY: a different camera angle, framing, subject position and arrangement, and a different background.",
    "Someone comparing the two must see a different picture of the same topic.",
    "- Fashion / beauty / products: the same item and style (same color and silhouette), newly shot —",
    "  different pose, angle and setting. If a product's package or label is visible, keep the same product with its",
    "  brand name and label printed on it exactly and legibly (never mirrored, never replaced with a generic package).",
    "- People: NEVER reproduce a real person's face or likeness. Replace them with a clearly different, fictional person",
    "  shown from the FRONT with the face clearly visible (never from behind or in silhouette).",
    "- News / events: do not fabricate a realistic depiction of a specific real event; use a symbolic scene of the topic.",
    "- Documents, charts, screenshots, illustrations: redraw as a clean generic image with no readable text.",
    "- If the slide is mostly a plain graphic background (solid color, gradient, pattern) with text on it,",
    "  return just that clean background with no text.",
    "",
    "PHOTOREALISM: it should look like an ordinary real photo, not AI-generated — natural textures and lighting,",
    "no plastic or over-smooth surfaces, no exaggerated colors.",
    "",
    "REMOVE ALL TEXT AND OVERLAYS: titles, captions, subtitles, text boxes, gradient bands, watermarks, @handles,",
    'the "[광고]" label, page numbers, logos, stickers, frames and borders. Fill those areas naturally.',
    "The output is one clean full-bleed photo with no letters, numbers, Korean or English characters anywhere. Do not add any new text.",
    "같은 주제·분위기·색감의 새 사진으로 만들되 구도·각도·배경은 확실히 다르게. 글자는 전부 지워라.",
    "실존 인물의 얼굴은 절대 재현하지 말고, 새로 지어낸 다른 사람으로 바꾸되 정면에 얼굴이 보이게.",
  ].join("\n");
}

/** 제품명·상호가 보이는 장: 같은 제품(라벨 글씨 그대로)을 새 구도·새 배경으로 다시 찍은 사진 */
function brandPrompt() {
  return [
    "Re-shoot this product photo as a NEW photo of the SAME physical product.",
    "",
    "KEEP EXACTLY THE SAME (most important):",
    "- the product's physical form: the same type of container (a tube stays a tube with the same cap and the same crimped end,",
    "  a bottle stays a bottle, a box stays a box, a bag stays a bag) — same shape, same proportions, same size relative to a hand.",
    "  Never turn it into a different kind of package (e.g. tube → sachet/pouch, bottle → jar).",
    "- every color, graphic and ALL text printed on the product / package / label / sign — brand name and product name exactly the same,",
    "  sharp, correctly spelled and easy to read (Korean and English). Never mirror, blur or replace the label, never invent a brand.",
    "- if there is food, the same food and colors.",
    "",
    "CHANGE (so it is clearly a different photo):",
    "- a new background and surface (different room, table, cloth or props),",
    "- a different hand (or no hand / product placed on a surface) and a slightly rotated product,",
    "- a slightly different camera angle and framing. Keep the whole product fully in frame.",
    "",
    "PHOTOREALISM: an ordinary real photo, natural light and textures, not AI-looking.",
    "",
    "REMOVE everything overlaid on top of the photo afterwards: card-news titles, captions, text boxes, gradient bands, watermarks,",
    'the "[광고]" label, "이미지는 참고용" notes, stickers. Only the text physically printed on the product or sign remains.',
    "제품의 형태(튜브·뚜껑·끝 주름·비율)와 인쇄된 제품명 글씨는 원본과 똑같이. 배경·바닥·손·소품만 새로, 각도는 살짝만. 덧씌운 카드뉴스 글자는 전부 지울 것.",
  ].join("\n");
}

/** 원본 사진 없이 글만 있는 장(음식 아님): 글 주제로 새 사진 */
function generalTextPrompt(topic: string) {
  return [
    "A realistic, natural-looking photo for an Instagram card-news slide about the topic below, vertical 4:5.",
    `Topic (Korean, do NOT write it in the image): ${topic.slice(0, 300)}`,
    "Never depict a real, identifiable person's face; use anonymous people or a symbolic scene instead.",
    "No text, letters, numbers, logos or watermarks anywhere.",
  ].join("\n");
}

export type ImageGenRequest = {
  image?: string | null;
  title?: string;
  body?: string;
  /** 글만 있는 장에서 쓸 사진 종류 (사진이 있으면 서버가 직접 판별) */
  recipe?: boolean;
};

function parseDataUrl(d: string): { type: string; data: Buffer } {
  const m = d.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) throw new UserFacingError("사진 형식이 올바르지 않아요. 사진을 다시 넣어 주세요.");
  return { type: m[1], data: Buffer.from(m[2], "base64") };
}

/**
 * 슬라이드 사진을 '원본처럼 사실적이지만 구도·배경·배치만 바뀐, 글자 없는' 새 사진으로 바꾼다.
 * 원본 사진이 없으면 슬라이드 글로 만든다. 결과는 JPEG data URL.
 */
export async function remakeSlideImage({ image, title = "", body = "", recipe = true }: ImageGenRequest): Promise<string> {
  const topic = `${title}\n${body}`.trim();
  if (!image && !topic) throw new UserFacingError("먼저 사진을 넣거나 글을 적어 주세요.");
  const source = image ? parseDataUrl(image) : null;
  if (isMockMode()) return mockImage();
  const startedAt = Date.now();

  const common = {
    model: IMAGE_MODEL,
    n: 1,
    size: SIZE,
    quality: QUALITY,
    output_format: "jpeg" as const,
    output_compression: 90,
  };
  // 비용 보호: 이미지 생성은 실패해도 자동 재시도하지 않음
  const client = openai({ maxRetries: 0, timeout: 150_000 });

  let res;
  if (!source) {
    res = await client.images.generate({ ...common, prompt: recipe ? textPrompt(topic) : generalTextPrompt(topic) });
  } else {
    const kind = await photoKind(client, image!);
    // 사람이 주인공인 장: 인물은 손대지 않는다 — 원본 그대로 두고 덧씌운 글자 자리만 지워 메운다
    if (kind?.person && !kind.food) {
      const precise = await findOverlays(client, image!);
      return keepPerson(client, source.data, [...kind.overlays, ...(precise ?? [])], { model: common.model, size: common.size, quality: common.quality }, startedAt + 225_000);
    }
    // 제품명·상호가 보이는 장: 사진은 새로 각색하되 제품·포장·간판 글씨는 그대로 또렷하게 (뒤집기 없음)
    if (kind?.brand) {
      // 자르지 않고 통째로 — 잘라 넣으면 뚜껑 같은 부분이 사라져 AI가 제품 모양을 새로 지어낸다 (튜브 → 파우치)
      const whole = await sharp(source.data).rotate().png().toBuffer();
      const file = await toFile(whole, "slide.png", { type: "image/png" });
      const edit = (fidelity: boolean) =>
        client.images.edit({ ...common, image: file, prompt: brandPrompt(), ...(fidelity ? { input_fidelity: "high" as const } : {}) });
      res = await edit(true).catch((e) => {
        if (e instanceof OpenAI.APIError && e.status === 400 && /fidelity/i.test(e.message)) return edit(false);
        throw e;
      });
    } else if (!kind?.food) {
    // 음식 아님: 구도를 미리 바꾸고, 원본 충실도는 끈 채 같은 주제의 새 사진으로
    const file = await toFile(await reframe(source.data), "slide.png", { type: "image/png" });
    res = await client.images.edit({ ...common, image: file, prompt: generalPrompt() });
    } else {
    const analysis = MODE === "describe" ? await analyze(client, image!) : null;
    if (analysis) {
      res = await client.images.generate({
        ...common,
        prompt: describedPrompt(analysis, pickVariation(analysis.original_angle)),
      });
    } else {
      const framed = await reframe(source.data);
      const file = await toFile(framed, "slide.png", { type: "image/png" });
      const edit = (fidelity: boolean) =>
        client.images.edit({
          ...common,
          image: file,
          prompt: editPrompt(),
          ...(fidelity ? { input_fidelity: "high" as const } : {}),
        });
      // 원본 충실도 '높음'을 켠다. 모델이 이 옵션을 안 받으면 그때만 빼고 한 번 더
      res = await edit(true).catch((e) => {
        if (e instanceof OpenAI.APIError && e.status === 400 && /fidelity/i.test(e.message)) return edit(false);
        throw e;
      });
    }
    }
  }

  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new UserFacingError("새 사진을 만들지 못했어요. 다시 한 번 눌러 주세요.");
  if (!source) return `data:image/jpeg;base64,${b64}`;
  // 색감은 원본에 다시 맞춘다 (AI가 색을 바꿔 덜 맛있어 보이는 걸 막음)
  const matched = await matchColors(Buffer.from(b64, "base64"), source.data).catch((e) => {
    console.error("[image-gen] 색감 맞추기 실패", e);
    return null;
  });
  return `data:image/jpeg;base64,${(matched ?? Buffer.from(b64, "base64")).toString("base64")}`;
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * 사람이 주인공이거나 제품명·상호가 보이는 장 — 인물·제품(라벨 글씨 포함)은 **원본 픽셀 그대로** 둔다.
 * 덧씌운 글자 자리만 AI로 지워 메우고, 그 부분만 원본 위에 덮는다. 새 글은 앱이 그 위에 올린다.
 */
export async function keepPerson(
  client: OpenAI,
  input: Buffer,
  boxes: Box[],
  common: { model: string; size: string; quality: Quality },
  deadline = Date.now() + 200_000,
): Promise<string> {
  let out = await erase(client, input, boxes, common);
  // 지운 뒤 다시 검사: 덧씌운 글자·워터마크가 남아 있으면 그 자리만 한 번 더 지운다 (최대 2번)
  // 서버 시간 제한(240초)에 걸려 통째로 실패하지 않게, 남은 시간이 넉넉할 때만
  for (let round = 0; round < 2 && deadline - Date.now() > 100_000; round++) {
    const left = await findOverlays(client, `data:image/png;base64,${out.toString("base64")}`, true);
    if (!left?.length) break;
    const again = await erase(client, out, left, common).catch((e) => {
      if (e instanceof OpenAI.APIError && (e.status === 401 || e.status === 402)) throw e;
      console.error("[image-gen] 남은 글자 다시 지우기 실패", e);
      return null;
    });
    if (!again) break;
    out = again;
  }
  // 사용자 결정: 인물 사진은 글자만 지우고 그대로 쓴다 (확대·뒤집기 없음)
  const jpg = await sharp(out).jpeg({ quality: 92 }).toBuffer();
  return `data:image/jpeg;base64,${jpg.toString("base64")}`;
}

/** 덧씌운 글자 자리만 AI로 지워 메운다. 그 밖의 픽셀은 원본 그대로. 결과는 PNG */
async function erase(
  client: OpenAI,
  input: Buffer,
  boxes: Box[],
  common: { model: string; size: string; quality: Quality },
): Promise<Buffer> {
  const img = sharp(input).rotate();
  const { width: W = 1080, height: H = 1350 } = await img.metadata();
  const orig = await img.png().toBuffer();
  // 글상자 가장자리·그림자까지 덮도록 넉넉하게 (좁게 잡으면 글상자가 반만 지워진다)
  const pad = 0.04;
  const rects = boxes
    .map((b) => {
      const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
      const x2 = Math.min(1, b.x + b.w + pad), y2 = Math.min(1, b.y + b.h + pad);
      return { x: Math.round(x * W), y: Math.round(y * H), w: Math.round((x2 - x) * W), h: Math.round((y2 - y) * H) };
    })
    .filter((r) => r.w > 4 && r.h > 4);

  let base = orig;
  if (rects.length) {
    const svg = (fill: string, bg: string) =>
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="${bg}"/>` +
          rects.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="6" fill="${fill}"/>`).join("") +
          "</svg>",
      );
    // AI 결과를 덮을 자리(글자 자리, 가장자리는 부드럽게) — 인물 픽셀은 원본 그대로
    const alphaFull = await sharp(svg("white", "black")).blur(6).greyscale().toColourspace("b-w").png().toBuffer();
    const maskFull = await sharp(svg("black", "white")).png().toBuffer();

    /** 한 구역(사진 전체 또는 글자 주변만 잘라 낸 부분)의 글자 자리를 지워 메운 조각 */
    const inpaint = async (r: Region, size: string) => {
      const [sw, sh] = size.split("x").map(Number);
      const cut = (buf: Buffer) => sharp(buf).extract({ left: r.x, top: r.y, width: r.w, height: r.h });
      const src = await cut(orig).resize(sw, sh, { fit: "fill" }).png().toBuffer();
      // OpenAI 마스크: 투명한 곳만 고친다
      const mask = await cut(maskFull)
        .resize(sw, sh, { fit: "fill" })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
        .then(({ data, info }) => {
          for (let i = 0; i < data.length; i += 4) data[i + 3] = data[i] < 128 ? 0 : 255;
          return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
        });
      const res = await client.images.edit({
        ...common,
        size: size as typeof common.size,
        n: 1,
        output_format: "png",
        image: await toFile(src, "slide.png", { type: "image/png" }),
        mask: await toFile(mask, "mask.png", { type: "image/png" }),
        prompt: [
          "Remove ONLY the overlaid text, caption boxes, labels, watermarks and stickers inside the masked areas,",
          "(text printed on a product package or a sign is part of the photo — if any is inside the mask, keep it as it was),",
          "and fill those areas with exactly what would naturally be behind them (continue the clothing, body, background, wall, etc.).",
          "Do not change anything else. Keep the person, face, hair, glasses, clothes, pose, lighting and colors exactly the same.",
          "No text, letters or logos in the result. 글상자·자막·워터마크만 지우고 나머지는 그대로.",
        ].join("\n"),
      });
      const b64 = res.data?.[0]?.b64_json;
      if (!b64) throw new UserFacingError("새 사진을 만들지 못했어요. 다시 한 번 눌러 주세요.");
      const patch = await sharp(Buffer.from(b64, "base64")).resize(r.w, r.h, { fit: "fill" }).removeAlpha().toBuffer();
      const alpha = await cut(alphaFull).greyscale().toColourspace("b-w").raw().toBuffer();
      return {
        input: await sharp(patch).joinChannel(alpha, { raw: { width: r.w, height: r.h, channels: 1 } }).png().toBuffer(),
        left: r.x,
        top: r.y,
      };
    };

    // 비용·시간 절약: 사진 전체가 아니라 글자 주변만 잘라 고친다 (AI 비용은 만드는 넓이에 비례)
    const crops = FLEX_SIZE ? overlayCrops(rects, W, H) : null;
    let patches: { input: Buffer; left: number; top: number }[];
    try {
      if (!crops) throw new Error("full");
      patches = await Promise.all(crops.map((c) => inpaint(c.region, c.size)));
    } catch (e) {
      if (crops && !(e instanceof OpenAI.APIError && e.status === 400)) throw e;
      // 잘라 고치기가 안 되는 모델·크기면 예전처럼 사진 전체로
      patches = [await inpaint({ x: 0, y: 0, w: W, h: H }, common.size)];
    }
    base = await sharp(orig).composite(patches).png().toBuffer();
  }
  return base;
}

type Region = { x: number; y: number; w: number; h: number };

/** 크기를 마음대로 정할 수 있는 모델(gpt-image-2.5 계열)만 잘라 고치기를 쓴다 */
const FLEX_SIZE = /^gpt-image-2\.5/.test(IMAGE_MODEL);

/**
 * 글자 자리 전체를 감싸는 직사각형 하나(주변 배경 여유 포함)와, AI에 요청할 크기를 정한다.
 * 이미지 모델은 최소 약 65만 픽셀·비율 3:1 이내라서 그 조건에 맞춰 키운다.
 * 사진 전체 대비 아끼는 게 15% 미만이면 null → 사진 전체를 고친다(예전 방식).
 */
const MIN_PIXELS = 655_360;
const FULL_PIXELS = 1088 * 1360;
export function overlayCrops(rects: Region[], W: number, H: number): { region: Region; size: string }[] | null {
  if (!rects.length) return null;
  const ctx = Math.round(Math.min(W, H) * 0.1); // 지운 자리를 자연스럽게 메우도록 주변 배경 여유
  const x1 = Math.min(...rects.map((r) => r.x)), y1 = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w)), y2 = Math.max(...rects.map((r) => r.y + r.h));
  let w = Math.min(W, x2 - x1 + ctx * 2), h = Math.min(H, y2 - y1 + ctx * 2);
  // 비율 3:1 이내
  h = Math.min(H, Math.max(h, Math.ceil(w / 3)));
  w = Math.min(W, Math.max(w, Math.ceil(h / 3)));
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  const region = {
    x: Math.round(Math.min(Math.max(0, cx - w / 2), W - w)),
    y: Math.round(Math.min(Math.max(0, cy - h / 2), H - h)),
    w: Math.round(w),
    h: Math.round(h),
  };
  // 요청 크기: 원본 해상도 그대로(16의 배수), 최소 픽셀 수에 모자라면 같은 비율로 키운다
  const k = Math.max(1, Math.sqrt(MIN_PIXELS / (region.w * region.h)));
  const s = (n: number) => Math.ceil((n * k) / 16) * 16;
  const sw = s(region.w), sh = s(region.h);
  if (sw * sh > FULL_PIXELS * 0.85) return null;
  return [{ region, size: `${sw}x${sh}` }];
}

/**
 * 편집 모델에 넣기 전에 구도를 미리 바꿔 둔다 — 좌우 뒤집기 + 다른 곳을 중심으로 살짝 확대.
 * 픽셀을 옮기기만 하므로 색감·음식은 그대로다.
 */
export async function reframe(input: Buffer, allowFlip = true): Promise<Buffer> {
  const img = sharp(input).rotate();
  const { width = 1080, height = 1350 } = await img.metadata();
  const zoom = 0.82 + Math.random() * 0.1; // 82~92% 영역만 남김
  const w = Math.round(width * zoom);
  const h = Math.round(height * zoom);
  const left = Math.round((width - w) * Math.random());
  const top = Math.round((height - h) * (0.2 + Math.random() * 0.4)); // 위아래 끝(글자 띠)은 덜 고름
  let out = img.extract({ left, top, width: w, height: h });
  if (allowFlip && Math.random() < 0.7) out = out.flop(); // 좌우 뒤집기 (제품 글씨가 있으면 안 함 — 글자가 거울처럼 뒤집힘)
  return out.resize(width, height, { fit: "fill" }).png().toBuffer();
}

/**
 * 결과 사진의 색감(채널별 평균·대비)을 원본 사진에 맞춘다.
 * 원본 통계는 가운데 영역에서만 잰다 — 카드뉴스 위아래 글자 띠·그라데이션이 섞이지 않게.
 */
export async function matchColors(out: Buffer, ref: Buffer): Promise<Buffer> {
  // 가운데 영역의 채널별 평균·표준편차 + 평균 채도
  const stats = async (buf: Buffer) => {
    const small = await sharp(buf).rotate().resize(256, 320, { fit: "fill" }).toBuffer();
    const { data } = await sharp(small)
      .extract({ left: 38, top: 64, width: 180, height: 192 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const n = data.length / 3;
    const sum = [0, 0, 0];
    const sq = [0, 0, 0];
    let sat = 0;
    for (let i = 0; i < data.length; i += 3) {
      const px = [data[i], data[i + 1], data[i + 2]];
      for (let c = 0; c < 3; c++) { sum[c] += px[c]; sq[c] += px[c] ** 2; }
      const mx = Math.max(...px);
      sat += mx ? (mx - Math.min(...px)) / mx : 0;
    }
    const ch = sum.map((m, c) => ({ mu: m / n, sd: Math.sqrt(Math.max(1, sq[c] / n - (m / n) ** 2)) }));
    return { ch, sat: sat / n };
  };
  const STRENGTH = 0.8; // 100%로 맞추면 부자연스러울 때가 있어 80%만
  const ref0 = await stats(ref);
  const out0 = await stats(out);

  // 1) 채널별 밝기·색온도 맞추기
  const r = ref0.ch, o = out0.ch;
  const gain = o.map((s, c) => Math.min(1.35, Math.max(0.75, r[c].sd / s.sd)));
  const lut = [0, 1, 2].map((c) =>
    Uint8ClampedArray.from({ length: 256 }, (_, v) => {
      const t = (v - o[c].mu) * gain[c] + r[c].mu;
      return Math.round(v + (t - v) * STRENGTH);
    }),
  );
  const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 3) for (let c = 0; c < 3; c++) data[i + c] = lut[c][data[i + c]];
  const toned = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer();

  // 2) 채도 맞추기 (음식이 칙칙해지는 게 '덜 맛있어 보이는' 가장 큰 원인)
  const sat1 = (await stats(toned)).sat;
  const ratio = sat1 > 0.01 ? ref0.sat / sat1 : 1;
  const satGain = Math.min(1.5, Math.max(0.8, 1 + (ratio - 1) * STRENGTH));
  return sharp(toned).modulate({ saturation: satGain }).jpeg({ quality: 92 }).toBuffer();
}

/** 데모 모드: 실제 호출 대신 글자 없는 그러데이션 자리표시 사진 */
function mockImage(): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350">' +
    '<defs><radialGradient id="g" cx="50%" cy="45%" r="75%"><stop offset="0" stop-color="#f4a261"/>' +
    '<stop offset="0.55" stop-color="#c8553d"/><stop offset="1" stop-color="#3d2b24"/></radialGradient></defs>' +
    '<rect width="100%" height="100%" fill="url(#g)"/>' +
    '<circle cx="540" cy="600" r="330" fill="#2b2b2b" opacity="0.85"/><circle cx="540" cy="600" r="290" fill="#d1495b"/>' +
    "</svg>";
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
