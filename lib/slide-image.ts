import { coverCrop, resizeImage } from "./client-images";
import { postAi } from "./ai-fetch";

/** 'AI 새 사진' 켜짐 여부 (빌드 시 값이 들어감). 기본 켜짐, "0"이면 끔 */
export const IMAGE_GEN_ENABLED = process.env.NEXT_PUBLIC_ENABLE_IMAGE_GEN !== "0";

/**
 * 사람이 나오는 게시물 — 한 게시물 안에서는 같은 '기준 인물'로 만든다.
 * 원본 사진(문자열)마다 사람이 나오는지 기억해 두고, 편집 화면에서 한 장만 다시 만들 때도 같은 인물을 쓴다.
 */
const people = new Map<string, boolean>();
let persona: Promise<string | null> | null = null;

/** 새 게시물을 시작할 때: 장마다 사람 여부를 가리고, 사람이 있으면 기준 인물을 만들기 시작한다 */
export async function preparePeople(images: (string | null)[]): Promise<boolean[]> {
  people.clear();
  persona = null;
  if (!IMAGE_GEN_ENABLED) return images.map(() => false);
  const small = await Promise.all(images.map((i) => (i ? resizeImage(i, 512, 0.8).catch(() => null) : null)));
  const flags = await postAi<{ people?: boolean[] }>("/api/people", { images: small }, "")
    .then((r) => images.map((_, i) => !!r.people?.[i]))
    .catch(() => images.map(() => false));
  images.forEach((img, i) => img && people.set(img, flags[i]));
  const withPeople = images.filter((img, i): img is string => !!img && flags[i]);
  if (withPeople.length) {
    persona = Promise.all(withPeople.slice(0, 3).map((i) => resizeImage(i, 1024, 0.85)))
      .then((imgs) => postAi<{ image?: string }>("/api/persona", { images: imgs }, ""))
      .then((r) => (r.image ? resizeImage(r.image, 1024, 0.9) : null))
      .catch(() => null); // 실패하면 사람 장도 일반 방식(정면 새 인물)으로
  }
  return flags;
}

/**
 * 한 장의 사진을 'AI 새 사진'으로 바꾼다.
 * 지금 사진을 적당한 크기로 줄여 보내고, 받은 사진을 1080×1350으로 꽉 차게 잘라 돌려준다.
 */
export async function makeAiPhoto(
  image: string | null,
  title: string,
  body: string,
  width: number,
  height: number,
): Promise<string> {
  const source = image ? await resizeImage(image, 1536, 0.85) : null;
  const face = image && people.get(image) && persona ? await persona : null;
  const fail = "새 사진을 만들지 못했어요. 다시 한 번 눌러 주세요.";
  const data = await postAi<{ image?: string }>("/api/image-gen", { image: source, title, body, persona: face }, fail);
  if (!data.image) throw new Error(fail);
  return coverCrop(data.image, width, height);
}
