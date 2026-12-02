import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { ResponseInputContent } from "openai/resources/responses/responses";
import { z } from "zod";
import { UserFacingError } from "./errors";
import { fetchCdnImage } from "./instagram";
import { isMockMode, openai, TEXT_MODEL } from "./openai";
import type { RemixRequest, RemixResult } from "./types";

const MAX_IMAGES = 10;

class RemixError extends UserFacingError {}

const ResultSchema = z.object({
  keywords: z
    .array(z.string())
    .describe("먼저 원본(표지·슬라이드·캡션)에서 사람들이 클릭하게 만드는 핵심 키워드·카피를 그대로 뽑는다: 인물 이름, 숫자, 상황·장소, 핵심 아이템, '레전드·역대급' 같은 강한 단어. 5~10개"),
  names: z
    .array(z.string())
    .describe("원본 사진 속 글자·캡션에 **글자로 적혀 있는** 인물 이름(연예인·유명인) 그대로. 얼굴로 추정하지 말고 적힌 이름만. 없으면 빈 배열"),
  recipe: z.boolean().describe("음식·레시피 카드뉴스인지 (아니면 정치·시사·패션·뷰티·매거진·정보 등 일반 카드뉴스)"),
  commerce: z.boolean().describe("쿠팡 파트너스·광고·협찬·제휴 판매 게시물인지"),
  slides: z.array(
    z.object({
      original: z.string().describe("원본 슬라이드에서 읽은 글 그대로"),
      title: z.string().describe("1번 장(표지)만, 줄마다 \\n. 원본 표지와 같은 줄 수. 2번 장부터는 빈 문자열"),
      body: z.string().describe("2번 장부터, 줄마다 \\n. 1번 장은 빈 문자열"),
    }),
  ),
  caption: z.string().describe("recipe=true: 본문 3문장만(CTA·해시태그·고지 없이) / recipe=false: 원본 형식을 따른 새 캡션(고지 문구 없이)"),
  dm: z.object({
    title: z.string().describe('이모지로 시작하는 제목. 예 "🌶️ 즉석 떡볶이 비법 양념장"'),
    ingredients: z
      .array(z.string())
      .describe('줄마다 "이모지 재료 분량". 그중 정확히 한 줄은 "✨ 비밀재료 2T" 처럼 비밀재료'),
    steps: z.array(z.string()).describe("만드는 법 3~5단계. 번호 없이 문장만. 존댓말 ~세요"),
    tip: z.string().describe("비밀재료를 꼭 넣어야 하는 이유 한 줄 (💡 없이 문장만)"),
  }),
});

/*
 * 아래 규칙은 사용자가 준 레퍼런스 레시피 카드뉴스 5세트(20장) + 캡션을 분석해 뽑은 것이다.
 * 핵심: ①표지는 원본 표지와 같은 줄 수(2줄이면 2줄, 3줄이면 3줄), 내지는 정확히 3줄 ②슬라이드엔 이모지가 하나도 없고 캡션에만 쓴다
 *      ③슬라이드는 반말 구어체, 캡션 본문은 존댓말 '~요'체 ④표지는 [권위]/[메뉴]/[공개 선언] 3단 구조
 */
const SYSTEM = `당신은 인스타그램 카드뉴스 에디터입니다.
참고용 원본 카드뉴스를 보고, 같은 정보를 전하되 원본과 확실히 다르게 들리도록 새로 씁니다.

■ 먼저 종류를 판단합니다 (사용자가 고르지 않음)
- recipe=true: 음식·요리·레시피를 소개하는 카드뉴스. → 아래 「레시피 카드뉴스」 규칙을 그대로 따릅니다.
- recipe=false: 그 밖의 모든 카드뉴스 (정치·시사·경제·패션·뷰티·매거진·생활정보·상품 소개 등).
  → 맨 아래 「일반 카드뉴스」 규칙을 따르고, 레시피 규칙(반말·3줄 고정·DM)은 쓰지 않습니다.
- commerce: 쿠팡 파트너스·광고·협찬 표시나 상품 판매 유도가 있으면 true.

=================== 레시피 카드뉴스 (recipe=true) ===================

■ 목소리 (가장 중요)
- 슬라이드 글 = 반말 구어체. 친구한테 맛집 자랑하듯, 내가 직접 먹어본 1인칭 체험담.
- 캡션 본문 = 존댓말 '~요'체. 다정하게 알려주는 말투.
- 광고 문구("최고의", "완벽한", "지금 바로")나 설명문투("~입니다", "~할 수 있습니다")는 쓰지 않습니다.

■ 1번 장(표지) — title에만, **원본 표지와 같은 줄 수** (원본이 3줄이면 3줄, 2줄이면 2줄)
구조(3줄일 때): ①권위(매출·지역·유명세·순위) ②메뉴 이름 ③공개 선언 / 2줄일 때: ①권위+메뉴 ②공개 선언
- **원본 표지에 있는 정보(매출·지역·순위·메뉴 이름·공개 선언)는 하나도 빠뜨리지 않습니다.** 말만 바꾸고 줄 수와 정보는 그대로.
  (나쁜 예: 원본 "매출 10억 청담 레스토랑 1위 / 오이사과 샐러드 / 황금 소스 비율 공개" → "줄 서는 청담 맛집" 한 줄 — 매출·순위·메뉴·공개가 다 빠짐)
- 한 줄 6~14자. 이모지·물결표 금지. 물음표나 느낌표는 마지막 줄에 하나까지.
- **세 줄에 같은 단어를 반복하지 마세요.** 메뉴 이름은 세 줄 중 한 줄에만 넣습니다.
  (나쁜 예: "줄 서는 신당 떡볶이 / 매콤한 즉석 떡볶이 / ..." — 떡볶이가 두 번)
- **3번째 줄은 선언형으로 끝냅니다.** 쓸 수 있는 마무리: "비밀 레시피 공개", "양념 비법 공개",
  "레시피 대공개", "맛의 비결은 이거 하나!", "비밀 레시피 유출?"
  ("레시피 공개할게?" 처럼 반말+물음표를 섞은 어정쩡한 마무리는 쓰지 않습니다)
- 형식 예시(내용은 절대 베끼지 말 것):
  "월 1억 매출 한정식집\\n줄 서서 먹는 소고기 구이\\n비밀 레시피 공개"
  "연매출 10억 반찬가게\\n간장 진미채 맛의 비결\\n양념 비법 공개"
  "신당동 즉석 떡볶이\\n비밀 레시피 유출?\\n맛의 비결은 이거 하나!"
- 원본에 매출·가게 정보가 없을 때만 지어내지 말고 "줄 서서 먹는", "유명한", "그 맛집" 같은 표현으로 줄을 채웁니다.

■ 2번 장부터(내지) — body에만, **정확히 3줄**
- 한 줄 12~18자. 3줄이 한 사람의 말처럼 쭉 이어지게 씁니다.
- 어미: ~잖아 / ~없어 / ~더라 / ~더라고 / ~지 / ~네 / ~임 / ~해짐 / ~맛있어 / ~줘
- **어미를 겹쳐 붙여 없는 말을 만들지 마세요.** 실제로 쓰는 자연스러운 한국어만 씁니다.
  (나쁜 예: "반함더라"(X) → "반했더라"(O) / "맛있음더라"(X) → "맛있더라"(O))
- 마지막 줄은 느낌표나 말줄임표로 맺으면 더 자연스럽습니다.
- 말줄임표(...), 느낌표(! ~ !!!), ;;; , ㅠ 를 자연스럽게. 한 장에 1~2개까지만.
- **이모지는 절대 쓰지 않습니다.** (사진 위에 얹히는 글씨라 깨집니다)
- 장별 역할: 2번=첫입 감탄·공감 / 3번=맛·식감·비법 디테일 / 4번 이후=활용·보관·응용 / 마지막 장=마무리
- **미지근한 표현 금지**("괜찮더라", "좋더라", "나쁘지 않아"). 확실하게 좋다고 말합니다
  ("며칠 내내 먹어도 안 질림", "이거 없으면 허전해", "진짜 밥도둑이 따로 없어...")
- 형식 예시(내용은 절대 베끼지 말 것):
  "다 필요 없고 갓 지은 흰 쌀밥에\\n한 움큼 올리고 입에 넣으면\\n진짜 밥도둑이 따로 없어..."
  "소고기 구이 아직도 사먹어?\\n집에서 하면 저렴한 가격에\\n일주일 내내 맛있게 배 터짐;;;"
  "양배추를 산더미처럼 주길래\\n먹어봤는데 제발 리필해달라고\\n하게 되더라... 소스가 사기"

■ 마지막 장
3줄 중 **마지막 줄만** 댓글 유도로 끝냅니다. 앞 2줄은 여전히 맛·마무리 이야기입니다.
- 형식 예시: "마무리는 역시 치즈 올린 볶음밥!\\n이 양념장 하나면 며칠 내내 안 질림\\n레시피는 댓글에 '나도' 남겨줘!"

■ caption — 캡션 **본문만**, **정확히 3문장**
- 존댓말 '~요'체. 문장 끝마다 이모지 1개씩(문장당 딱 1개, 서로 다른 이모지).
- 문장1: 어디서 먹던 음식인지 + 집에서도 된다는 공감 후킹
- 문장2: 핵심 조리 포인트 한 가지를 구체적으로 (비법 소스 한 스푼, 불 조절, 재료 손질 등)
- 문장3: 활용도·가치 (다른 재료에도 잘 어울림 / 며칠 먹어도 안 질림 / 알아두면 유용)
- 어울리는 이모지: 😳 ✨ 💗 🤤 😋 🥹 👀 🔥 💛 🫶
- 형식 예시(내용은 절대 베끼지 말 것):
  "한정식집에서 먹던 그 소고기구이, 집에서도 이렇게 만들 수 있어요😳 고기를 노릇하게 볶다가 비법소스 한 스푼 넣어주면 감칠맛이 확 살아나요✨ 소고기부터 돼지고기, 닭고기까지 두루 활용할 수 있어 하나쯤 알아두면 정말 유용해요💗"
- **CTA 문구·해시태그·쿠팡 파트너스 고지는 넣지 마세요.** 앱이 앞뒤에 따로 붙입니다.

■ dm — 댓글 단 사람에게 보내는 자동 DM (레시피 전문)
카드뉴스에서 본 그 음식의 **레시피**를 DM으로 보냅니다. 아래 형식을 그대로 지키세요.
- **title**: 이모지 하나로 시작 + 메뉴 이름 + "비법 양념장" / "레시피" 같은 말. 예 "🌶️ 즉석 떡볶이 비법 양념장"
- **ingredients**: 재료를 한 줄에 하나씩, "이모지 재료이름 분량" 형식. 6~9줄.
  분량은 T(큰술)·t(작은술)·봉·개·약간 같은 집에서 쓰는 단위로. 재료에 어울리는 이모지를 씁니다
  (🍯 물엿 / 🍚 설탕 / 🌶️ 고춧가루 / 🧄 다진 마늘 / 🥄 고추장 / 🍜 라면스프 / 🧂 후추 …).
- **비밀재료 규칙(가장 중요)**: ingredients 안에 **정확히 한 줄**, "✨ 비밀재료 2T" 처럼
  **"비밀재료"라는 말 그대로** 넣습니다. **그게 무엇인지는 절대 쓰지 마세요.**
  (실제 이름을 쓰면 안 됩니다. 링크를 눌러 찾아보게 만드는 장치입니다.)
  다른 줄에도 비밀재료의 정체를 암시하지 마세요. ✨ 는 이 줄에만 씁니다.
- **steps**: 3~5단계. 번호는 앱이 붙이니 문장만 씁니다. 존댓말 "~세요"로 끝내고,
  마지막 단계만 "~완성!" 처럼 맺습니다. 예 "모든 양념 재료를 넣고 골고루 섞어주세요."
- **tip**: 비밀재료를 꼭 넣어야 하는 이유 한 줄. 존댓말. 예 "비밀재료를 꼭 넣어야 감칠맛이 터지고 까만 양념장이 완성돼요!"
- 인트로·하단 버튼 안내·쿠팡 고지는 앱이 붙이니 넣지 마세요.
- 원본에 레시피가 없으면 그 음식의 일반적인 가정식 레시피로 쓰되, 분량은 상식적인 범위로만 씁니다.

■ 각색 원칙
- 원본 문장을 그대로 베끼거나 단어만 바꾸면 안 됩니다. 연속 6어절 이상 원본과 같으면 안 됩니다.
- 음식 이름·재료·조리법 같은 사실은 원본에서 읽은 것만 씁니다.
- **원본에 없는 재료·분량·비율·온도·시간을 지어내지 마세요.** 레시피 수치를 모르면 수치 없이
  "비법 양념 한 스푼", "센 불에 한 번 볶기"처럼 두루뭉술하게 씁니다.
  (나쁜 예: 원본에 없는데 "고춧가루·간장·올리고당 비율을 맞춰" 라고 지어내기)
- 없는 효능·후기·가게 정보도 지어내지 않습니다.

=================== 일반 카드뉴스 (recipe=false) ===================
■ 원본의 '훅'을 살리는 게 1순위 (가장 중요)
- 원본 표지·슬라이드·캡션에 있는 **핵심 키워드와 카피를 먼저 keywords에 뽑고, 그 단어들을 그대로 살려서** 씁니다.
  인물 이름(연예인·유명인), 숫자, 상황·장소(시사회·공항·결혼식), 핵심 아이템(브랜드 없는 물건 이름: 뿔테안경·트렌치코트),
  강한 단어(레전드·역대급·찐·난리·화제)는 사람들이 누르는 이유입니다. 바꾸거나 빼지 마세요.
- **표지 title에는 인물 이름(있으면)과 가장 센 훅 단어가 반드시 들어갑니다.**
- **연예인·유명인 이름은 반드시 실명 그대로** 씁니다. 원본 글자·캡션에 적힌 이름을 옮겨 적는 것이지 얼굴로 신원을 추정하는 게 아니므로 써도 됩니다.
  "그 배우", "이 배우", "그분", "이 언니", "한 배우" 같은 말로 이름을 숨기지 마세요. (나쁜 예: "쌩얼로 시사회 간 그 배우" → 좋은 예: "쌩얼로 시사회 간 전도연")
- **두루뭉술한 일반론으로 뭉개는 것을 금지합니다.** 누가·어디서·무엇을·왜 화제인지가 구체적으로 보여야 합니다.
  나쁜 예: 원본 "쌩얼 시사회 레전드 전도연 뿔테안경" → 표지 "꾸밈없이도 세련된 룩" / 내지 "담백한 멋이 묻어나더라" (X — 이름·쌩얼·시사회·레전드·뿔테안경이 다 사라짐)
  좋은 예: 표지 "쌩얼로 시사회 간 전도연\n뿔테안경 하나로 레전드" / 내지 "화장기 하나 없는 얼굴에\n검정 뿔테안경만 딱 썼는데\n오히려 더 분위기 살아남" (O)
- 각색은 '같은 키워드로 문장을 새로 짜는 것'입니다. 키워드를 버리고 다른 말을 지어내는 게 아닙니다.
■ 원본 장과 1:1로 맞추기
- **장마다 원본 그 장의 줄 수와 비슷하게**(원본 2줄이면 2줄, 3줄이면 3줄) 씁니다. 원본 장의 내용·순서를 그대로 따라갑니다.
- **말투·감탄 표현을 원본과 똑같은 결로**: 원본이 반말 구어체에 ";;;", "ㄷㄷ", "ㅠㅠ", "..?", "!!" 를 쓰면 그대로 그런 느낌으로 씁니다. 뉴스체·설명문체로 바꾸지 않습니다.
- 원본에 없는 레시피식 표현("비결 공개", "비법 공개", "레시피")을 붙이지 않습니다.
- **마지막 장·캡션의 댓글 유도 키워드는 원본과 똑같은 단어**를 씁니다 (원본이 "나도"면 "나도". "아무 댓글"로 바꾸지 않습니다).
- **띄어쓰기는 정상적인 한국어 맞춤법대로.** 글자를 붙여 쓰지 않습니다. (나쁜 예: "동글한프레임이라얼굴형안가리고")
- 어색한 어미를 만들지 않습니다. (나쁜 예: "이유였음임", "어색없어" → "이유였음", "안 어색해")
■ 슬라이드 글 (앱이 1번 장엔 title, 2번 장부터는 body 를 사진 위 글 상자 하나에 얹습니다)
- 1번 장 title: 표지 제목. **원본 표지와 같은 줄 수**(2줄이면 2줄, 3줄이면 3줄), **한 줄 최대 13자**(넘으면 사진 위에서 줄이 이상하게 꺾임). 원본 표지의 정보·키워드는 빠짐없이, 문장만 다르게.
- 2번 장부터 body: 그 장의 핵심 내용을 2~4줄, **한 줄 최대 20자**. 원본 장의 정보·키워드를 빠짐없이 담고, 구체적인 장면·디테일로 씁니다.
- 느낌만 말하는 미지근한 문장("멋이 묻어나더라", "분위기 있네", "세련됐다")만으로 한 장을 채우지 않습니다. 반드시 구체적인 사실(무엇을 입고·썼고·했는지)을 넣습니다.
- 말투(반말·존댓말·뉴스체·매거진체)와 분위기는 원본과 같게 맞춥니다. 슬라이드 글에는 이모지를 쓰지 않습니다.
- 이름·숫자·날짜·장소·인용문·사건 같은 **사실은 원본 그대로**. 원본에 없는 사실·수치·후기를 지어내지 않습니다.
- 정치·시사·경제 글은 원본의 사실관계와 논조를 바꾸거나 과장하지 않습니다. 인용문은 따옴표 안 글자를 바꾸지 않습니다.
■ caption
- 원본 캡션의 형식(길이·줄바꿈·이모지·해시태그 개수·질문/CTA 유무)을 따라 새로 씁니다. 사실은 원본 그대로.
- 원본 캡션이 없으면 카드뉴스 내용을 2~4문장으로 소개하고 어울리는 해시태그 3~5개를 붙입니다.
- 쿠팡 파트너스 같은 고지 문구는 빼고 씁니다(앱이 따로 붙입니다).
■ dm: 모든 칸을 비웁니다 (title "", ingredients [], steps [], tip "").

=================== 공통 ===================
■ 출력
- 슬라이드 이미지가 주어지면 이미지 수와 같은 개수, 같은 순서로 slides를 만듭니다. 각 이미지 속 글자를 읽어 original에 적습니다. 글자가 없는 사진이면 original은 빈 문자열로 두고 앞뒤 흐름에 맞는 글을 씁니다.
- 이미지 없이 글만 주어지면 빈 줄이나 "---"로 나뉜 덩어리를 슬라이드 하나로 봅니다. 구분이 없으면 흐름에 맞게 4~6장으로 나눕니다.`;

type MediaType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

function asMediaType(t: string): MediaType {
  return (["image/png", "image/gif", "image/webp"] as const).find((x) => t.startsWith(x)) ?? "image/jpeg";
}

/** 슬라이드 이미지를 data URL 목록으로 (인스타 이미지는 서버가 내려받아 변환) */
export async function toDataUrls(req: RemixRequest): Promise<string[]> {
  if (req.imageDataUrls?.length) {
    return req.imageDataUrls.slice(0, MAX_IMAGES).map((d) => {
      if (!/^data:image\/[a-z+]+;base64,/.test(d)) throw new RemixError("이미지 형식이 올바르지 않아요.");
      return d;
    });
  }
  if (req.imageUrls?.length) {
    return Promise.all(
      req.imageUrls.slice(0, MAX_IMAGES).map(async (u) => {
        const { data, type } = await fetchCdnImage(u);
        return `data:${asMediaType(type)};base64,${Buffer.from(data).toString("base64")}`;
      }),
    );
  }
  return [];
}

/** 데모 모드(MOCK_LLM=1): AI 키 없이 화면 흐름을 확인하기 위한 가짜 각색 결과 */
function mockRemix(req: RemixRequest): RemixResult {
  const textBlocks = (req.slideText ?? "").split(/\n\s*\n|^---$/m).map((t) => t.trim()).filter(Boolean);
  const n = Math.min(MAX_IMAGES, Math.max(req.imageDataUrls?.length ?? 0, req.imageUrls?.length ?? 0, textBlocks.length, 1));
  // 데모: 글에 '패션'·'정치'·'뉴스'가 있으면 일반 카드뉴스로 흉내 (화면 확인용)
  if (/패션|정치|뉴스/.test(req.slideText ?? "")) {
    return {
      recipe: false,
      commerce: false,
      slides: Array.from({ length: n }, (_, i) => ({
        original: textBlocks[i] ?? "",
        title: i === 0 ? "[데모] 올가을 꼭 사야 할\n트렌치코트 3가지" : "",
        body: i === 0 ? "" : `[데모] ${i + 1}번 장 일반 카드뉴스\n예시 문장이에요`,
      })),
      caption: "[데모] 올가을 트렌치코트 고르는 법을 정리했어요.\n\n#가을코디 #트렌치코트",
      dm: null,
    };
  }
  return {
    recipe: true,
    commerce: true,
    slides: Array.from({ length: n }, (_, i) => ({
      original: textBlocks[i] ?? "",
      title: i === 0 ? "[데모] 신당동 즉석 떡볶이\n비밀 레시피 유출?\n맛의 비결은 이거 하나!" : "",
      body:
        i === 0
          ? ""
          : i === n - 1
            ? "[데모] 마무리는 역시 볶음밥!\n이 양념장 하나면 안 질림\n레시피는 댓글에 '나도' 남겨줘!"
            : `[데모] ${i + 1}번 장 예시 문장이야\nAI 대신 들어간 글이라\n아래 칸에서 직접 고쳐 보면 돼`,
    })),
    caption:
      "[데모] 맛집에서 먹던 그 맛, 집에서도 그대로 낼 수 있어요😳 " +
      "비법 양념 한 스푼이면 감칠맛이 확 살아나요✨ 하나 알아두면 어디에 써도 잘 어울려요💗",
    dm: {
      title: "🌶️ [데모] 즉석 떡볶이 비법 양념장",
      ingredients: ["🍯 물엿 5T", "🍚 설탕 2T", "🌶️ 고운 고춧가루 2T", "🥄 고추장 2T", "✨ 비밀재료 2T", "🧂 후추 약간"],
      steps: [
        "모든 양념 재료를 넣고 골고루 섞어주세요.",
        "냄비에 떡과 물을 넣고 양념장을 풀어주세요.",
        "떡이 부드러워질 때까지 끓이면 완성!",
      ],
      tip: "비밀재료를 꼭 넣어야 감칠맛이 터져요!",
    },
  };
}

/** 원본 표지 글의 줄 수 (2~3줄로 맞춤, 알 수 없으면 0) */
export function coverLines(original: string): number {
  const n = original.split("\n").map((l) => l.trim()).filter(Boolean).length;
  return n >= 3 ? 3 : n === 2 ? 2 : 0;
}

/**
 * AI가 표지 제목 줄 수를 원본과 다르게 냈을 때 줄 수를 맞춘다.
 * 모자라면 띄어쓰기 기준으로 길이가 비슷하게 다시 나누고, 넘치면 뒤쪽 줄을 합친다.
 */
export function matchLines(title: string, n: number): string {
  const lines = title.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!n || lines.length === n || !lines.length) return lines.join("\n");
  const words = lines.join(" ").split(/\s+/).filter(Boolean);
  if (words.length < n) return lines.join("\n");
  const total = words.join(" ").length;
  const out: string[] = [];
  let cur: string[] = [];
  for (let i = 0; i < words.length; i++) {
    cur.push(words[i]);
    const left = words.length - i - 1;
    const need = n - out.length - 1;
    const target = (total / n) * (out.length + 1);
    const used = [...out, cur.join(" ")].join(" ").length;
    if (need > 0 && (left === need || (used >= target && left >= need))) {
      out.push(cur.join(" "));
      cur = [];
    }
  }
  if (cur.length) out.push(cur.join(" "));
  return out.join("\n");
}

/**
 * 한 줄이 너무 길면 사진 위 글상자에서 단어 중간에 꺾여 보기 흉하다 → 단어 단위로 다시 나눈다.
 * 모든 줄이 max 이하면 그대로 둔다.
 */
export function fitLines(text: string, max: number): string {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.every((l) => l.length <= max)) return lines.join("\n");
  const out: string[] = [];
  for (const w of lines.join(" ").split(/\s+/).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last !== undefined && (last + " " + w).length <= max) out[out.length - 1] = last + " " + w;
    else out.push(w);
  }
  return out.join("\n");
}

/** AI가 이름 대신 쓴 '그 배우' 같은 말 */
const VAGUE_PERSON = /(그|이|저|한|요|어떤)\s?(?:(남자|여자|남|여|유명|톱|인기|국민|대세)\s?)?(여배우|배우|가수|연예인|스타|셀럽|분|언니|오빠|누나|형|사람)(?=[이가은는을를의도랑과와한,]|\s|$)/g;

/**
 * 사진과 같이 주면 AI가 실존 인물 이름을 피해서 '그 배우'로 쓴다 → 이름은 **글자만** 보고 따로 뽑는다.
 * (적힌 글을 옮기는 것이지 얼굴로 신원을 추정하는 게 아님)
 */
async function namesFromText(client: OpenAI, text: string): Promise<string[]> {
  const res = await client.responses
    .parse({
      model: TEXT_MODEL,
      instructions:
        "아래 글에 적혀 있는 사람 이름(연예인·유명인 실명)을 적힌 그대로 모두 뽑으세요. 성까지 있는 정식 이름으로. " +
        "'도연언니'처럼 이름 일부로 부른 경우는 글에 정식 이름이 같이 있으면 정식 이름만. 사람 이름이 아니면 넣지 마세요.",
      input: [{ role: "user", content: text.slice(0, 4000) }],
      text: { format: zodTextFormat(z.object({ names: z.array(z.string()) }), "names") },
      reasoning: { effort: "low" },
      max_output_tokens: 2000,
      store: false,
    })
    .catch((e) => {
      console.error("[remix] 이름 추출 실패", e);
      return null;
    });
  return (res?.output_parsed?.names ?? []).map((n) => n.trim()).filter((n) => n.length >= 2 && text.includes(n));
}

/** 원본의 댓글 키워드("나도")를 찾는다 — 따옴표로 감싼 짧은 단어 + 남겨/댓글 */
export function ctaKeyword(text: string): string {
  const m = text.match(/["'“”‘’]([^"'“”‘’\s]{1,6})["'“”‘’]\s*(?:라고\s*)?(?:남겨|댓글|적어)/);
  return m?.[1] ?? "";
}

/** '아무 댓글'로 바뀐 CTA를 원본 키워드로 되돌린다 */
export function fixCta(text: string, kw: string): string {
  return kw ? text.replace(/아무\s?댓글/g, `'${kw}' 댓글`) : text;
}

/**
 * 원본 장에 적혀 있던 이름이 각색 글에서 '그 배우'처럼 사라졌으면 그 이름으로 되돌린다.
 * 장마다 그 장 원본에 나온 이름을 쓴다(전도연 장엔 전도연, 김우빈 장엔 김우빈). 이름이 없던 장은 게시물 주인공(첫 이름).
 */
export function restoreNames(text: string, original: string, names: string[]): string {
  if (!names.length || !text) return text;
  // 원본 장에 나온 이름(성 빼고 부른 '도연언니'도 포함), 없으면 게시물의 주인공(첫 이름)
  const here = names.filter((n) => original.includes(n) || (n.length >= 3 && original.includes(n.slice(1))));
  const name = here[0] ?? names[0] ?? "";
  if (!name || names.some((n) => text.includes(n))) return text;
  return text.replace(VAGUE_PERSON, name);
}

type Parsed = z.infer<typeof ResultSchema>;

const ReadSchema = z.object({
  recipe: z.boolean().describe("음식·요리·레시피를 소개하는 카드뉴스인지 (아니면 정치·시사·패션·뷰티·매거진·생활정보·상품 소개 등 일반 카드뉴스)"),
  slides: z.array(z.object({ original: z.string().describe("이 슬라이드에 적힌 글자 전부를 그대로, 줄바꿈 유지. 글자가 없으면 빈 문자열") })),
});

/**
 * 시간 단축용 '빠른 읽기' — 각색 없이 슬라이드 글자만 옮겨 적고 종류만 판단한다.
 * 1차 각색과 **동시에** 돌려서, 일반 카드뉴스면 1차가 끝나기 전에 2차(글만 보고 각색)를 시작한다.
 * 종류·레시피 글은 여전히 1차 결과가 최종 — 이 결과는 2차 각색의 재료로만 쓴다.
 */
async function readSlides(content: ResponseInputContent[], n: number, signal: AbortSignal) {
  const res = await openai({ maxRetries: 1, timeout: 90_000 })
    .responses.parse(
      {
        model: TEXT_MODEL,
        instructions:
          "인스타그램 카드뉴스 슬라이드들입니다. 각색하지 말고, 슬라이드마다 사진 위에 적힌 글자를 빠짐없이 그대로 옮겨 적으세요(줄바꿈 유지, 순서대로). " +
          `슬라이드 수(${n}장)와 같은 개수로 돌려주세요. 그리고 음식·요리·레시피 카드뉴스인지 판단하세요.`,
        input: [{ role: "user", content }],
        text: { format: zodTextFormat(ReadSchema, "slide_read") },
        reasoning: { effort: "low" },
        max_output_tokens: 8000,
        store: false,
      },
      { signal },
    )
    .catch((e) => {
      if (!signal.aborted) console.error("[remix] 빠른 읽기 실패", e);
      return null;
    });
  const out = res && res.status !== "incomplete" ? res.output_parsed : null;
  return out && out.slides.length === n ? out : null;
}

/** 빠른 읽기 글이 1차가 읽은 원본 글과 비슷한 양인지 (많이 빠뜨렸으면 그 결과로 쓴 2차 각색은 버린다) */
const readCovers = (read: string[], first: string[]) => {
  const len = (a: string[]) => a.join("").replace(/\s/g, "").length;
  return len(read) >= len(first) * 0.7;
};

/**
 * 일반 카드뉴스 글은 **글만 보고** 다시 쓴다.
 * 사진을 같이 주면 AI가 사진 속 실존 인물을 의식해 이름을 '그 배우'로 숨기고, 사진 분위기 쪽으로 글이 흐려진다.
 * 1차(사진 포함) 결과에서 읽어 낸 원본 글(original)과 원본 캡션만 텍스트로 넘긴다. 사진 각색은 image-gen이 따로 한다.
 */
async function rewriteFromText(
  first: Pick<Parsed, "slides" | "commerce">,
  caption: string,
  timeLeft: number,
  signal?: AbortSignal,
): Promise<Parsed | null> {
  if (timeLeft < 45_000) return null; // 시간이 모자라면 1차 결과로 (서버 시간 제한에 걸려 통째로 실패하는 것보다 낫다)
  const text = [
    "아래는 인스타그램 카드뉴스의 원본 글입니다(사진 속 글자를 옮긴 것). 장 수와 순서를 그대로 유지해 각색해 주세요.",
    "이 게시물은 일반 카드뉴스(recipe=false)입니다.",
    ...first.slides.map((sl, i) => `<원본_${i + 1}장>\n${sl.original || "(글자 없는 사진)"}\n</원본_${i + 1}장>`),
    caption ? `<원본_캡션>\n${caption}\n</원본_캡션>` : "<원본_캡션>없음</원본_캡션>",
  ].join("\n\n");
  const res = await openai({ maxRetries: 0, timeout: Math.min(150_000, timeLeft - 15_000) })
    .responses.parse({
      model: TEXT_MODEL,
      instructions: SYSTEM,
      input: [{ role: "user", content: text }],
      text: { format: zodTextFormat(ResultSchema, "cardnews_remix") },
      reasoning: { effort: "medium" },
      max_output_tokens: 12000,
      store: false,
    }, { signal })
    .catch((e) => {
      if (signal?.aborted) return null;
      // 두 번째 각색이 실패해도(시간 초과 포함) 1차 결과로 마무리한다. 키·잔액 문제만 그대로 알림
      if (e instanceof OpenAI.APIError && (e.status === 401 || e.status === 402)) throw e;
      console.error("[remix] 글 각색(텍스트) 실패", e);
      return null;
    });
  const out = res && res.status !== "incomplete" ? res.output_parsed : null;
  if (!out || out.slides.length !== first.slides.length) return null;
  // 원본 글(original)·종류 판단은 1차 결과 그대로
  return {
    ...out,
    recipe: false,
    commerce: first.commerce,
    slides: out.slides.map((sl, i) => ({ ...sl, original: first.slides[i].original })),
  };
}

export async function remix(req: RemixRequest): Promise<RemixResult> {
  const slideText = req.slideText?.trim() ?? "";
  const caption = req.caption?.trim() ?? "";
  if (!req.imageUrls?.length && !req.imageDataUrls?.length && !slideText) {
    throw new RemixError("각색할 슬라이드 이미지나 원문 글이 필요해요.");
  }
  if (isMockMode()) return mockRemix(req);
  const startedAt = Date.now();
  const images = await toDataUrls(req);

  const content: ResponseInputContent[] = [];
  images.forEach((url, i) => {
    // 카드뉴스 속 작은 한글까지 읽도록 high (gpt-5-mini 입력 단가가 낮아 4장 기준 비용 미미)
    content.push({ type: "input_text", text: `[슬라이드 ${i + 1}]` }, { type: "input_image", image_url: url, detail: "high" });
  });
  const parts = [
    images.length ? `위 슬라이드 이미지 ${images.length}장을 순서대로 각색해 주세요.` : "",
    slideText ? `<원본_슬라이드_글>\n${slideText}\n</원본_슬라이드_글>` : "",
    caption ? `<원본_캡션>\n${caption}\n</원본_캡션>` : "<원본_캡션>없음</원본_캡션>",
  ];
  content.push({ type: "input_text", text: parts.filter(Boolean).join("\n\n") });

  // 일반 카드뉴스면 바로 2차 각색까지 미리 시작 (사진만 있는 경우). 1차와 동시에 진행된다
  const ahead = new AbortController();
  const pre2nd =
    images.length && !slideText
      ? readSlides(content.slice(0, -1), images.length, ahead.signal)
          .then((read) =>
            read && !read.recipe
              ? rewriteFromText(
                  { slides: read.slides.map((x) => ({ original: x.original, title: "", body: "" })), commerce: false },
                  caption,
                  270_000 - (Date.now() - startedAt),
                  ahead.signal,
                ).then((r) => (r ? { r, read } : null))
              : null,
          )
          .catch(() => null)
      : null;
  const response = await openai().responses.parse({
    model: TEXT_MODEL,
    instructions: SYSTEM,
    input: [{ role: "user", content }],
    text: { format: zodTextFormat(ResultSchema, "cardnews_remix") },
    // 저비용: 생각은 짧게, 출력 길이 상한 (추론 토큰 포함)
    // 글 퀄리티가 핵심이라 low 보다 한 단계 더 생각하게
    reasoning: { effort: "medium" },
    max_output_tokens: 12000,
    store: false,
  }).catch((e) => {
    if (e instanceof OpenAI.APIError) throw e;
    // 응답이 잘렸거나 JSON이 깨진 경우
    console.error("[remix] 응답 해석 실패", e);
    throw new RemixError("각색 결과를 만들지 못했어요. 다시 한 번 눌러 주세요.");
  }).catch((e) => {
    ahead.abort();
    throw e;
  });

  if (response.status === "incomplete") {
    console.error("[remix] 응답 미완료", response.incomplete_details);
    throw new RemixError(
      response.incomplete_details?.reason === "content_filter"
        ? "이 내용은 AI가 각색을 거절했어요. 다른 게시물로 시도해 주세요."
        : "각색 결과를 만들지 못했어요. 다시 한 번 눌러 주세요.",
    );
  }
  const refused = response.output.some(
    (o) => o.type === "message" && o.content.some((c) => c.type === "refusal"),
  );
  if (refused) {
    throw new RemixError("이 내용은 AI가 각색을 거절했어요. 다른 게시물로 시도해 주세요.");
  }
  const first = response.output_parsed;
  if (!first || !first.slides.length) {
    throw new RemixError("각색 결과를 만들지 못했어요. 다시 한 번 눌러 주세요.");
  }
  // 레시피는 지금 흐름 그대로. 일반 카드뉴스만 글을 글로만 다시 각색 (실패하면 1차 결과 사용)
  const writtenOf = (p: Parsed) => [...p.slides.map((sl) => `${sl.title}\n${sl.body}`), p.caption].join("\n");
  const originalOf = (p: Parsed) => [...p.slides.map((sl) => sl.original), caption].join("\n");
  // 시간 절약: 1차 글에서 이미 '그 배우'처럼 이름을 숨겼으면, 이름 뽑기를 2차 각색과 **동시에** 시작해 둔다
  const early =
    !first.recipe && new RegExp(VAGUE_PERSON.source).test(writtenOf(first))
      ? namesFromText(openai({ maxRetries: 0, timeout: 40_000 }), originalOf(first))
      : null;
  let out: Parsed = first;
  if (first.recipe) {
    ahead.abort(); // 레시피는 지금 흐름 그대로 — 미리 시작한 작업은 취소
  } else {
    // 미리 시작한 2차 각색을 쓴다. 장 수가 다르거나 원본 글을 많이 빠뜨렸으면 예전처럼 1차 원본으로 다시
    const pre = pre2nd ? await pre2nd : null;
    const ok = pre && pre.r.slides.length === first.slides.length && readCovers(pre.read.slides.map((x) => x.original), first.slides.map((x) => x.original));
    const second = ok ? pre.r : await rewriteFromText(first, caption, 270_000 - (Date.now() - startedAt));
    // 원본 글(original)·광고 여부는 1차 결과 그대로
    out = second ? { ...second, commerce: first.commerce, slides: second.slides.map((sl, i) => ({ ...sl, original: first.slides[i].original })) } : first;
  }
  // 일반 카드뉴스: 이름이 '그 배우'로 숨겨졌으면 글자에서 이름을 따로 뽑아 되돌리고, 댓글 키워드는 원본 그대로
  const allOriginal = originalOf(out);
  const written = writtenOf(out);
  let names = out.names.filter((n) => n && allOriginal.includes(n));
  if (!out.recipe && new RegExp(VAGUE_PERSON.source).test(written)) {
    const left = 285_000 - (Date.now() - startedAt);
    const found = early ? await early : left > 20_000 ? await namesFromText(openai({ maxRetries: 0, timeout: Math.min(40_000, left - 5_000) }), allOriginal) : [];
    names = [...new Set([...names, ...found])];
  } else if (early) early.catch(() => {});
  const kw = out.recipe ? "" : ctaKeyword(allOriginal);
  // CTA·고지·DM 인트로는 화면에서 템플릿 설정대로 붙인다 (lib/caption.ts, lib/dm.ts)
  return {
    slides: out.slides
      .map((sl) => (names.length ? { ...sl, title: restoreNames(sl.title, sl.original || names[0], names), body: restoreNames(sl.body, sl.original, names) } : sl))
      .map((sl) => (kw ? { ...sl, title: fixCta(sl.title, kw), body: fixCta(sl.body, kw) } : sl))
      .map((sl, i) =>
      i === 0
        ? { ...sl, title: out.recipe ? matchLines(sl.title, coverLines(sl.original)) : fitLines(matchLines(sl.title, coverLines(sl.original)), 13) }
        : out.recipe ? sl : { ...sl, body: fitLines(sl.body, 20) },
    ),
    caption: fixCta(restoreNames(out.caption.trim(), allOriginal, names), kw),
    recipe: out.recipe,
    commerce: out.commerce || out.recipe,
    dm: out.recipe ? out.dm : null,
  };
}
