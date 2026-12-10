/** 힉스필드에 보내는 지시문 (서버 전용 아님 — 순수 함수) */
type Plan = { people: string; product: string };

/** 장면 사진 바꾸기 지시 (힉스필드 사진 편집) */
export function editPrompt(plan: Plan, change: string): string {
  return [
    "Recreate this exact video frame with the same composition, camera angle, framing, poses, hand positions and lighting.",
    `Replace the people with Korean people (${plan.people}) with natural Korean faces, hair and styling.`,
    "Make the background look like a real place in Korea while keeping the same layout.",
    `Keep the product exactly identical: ${plan.product}.`,
    change ? `Also: ${change}.` : "",
    "Remove every overlaid caption, subtitle, emoji sticker, logo, username, watermark and UI element. No text anywhere.",
    "Photorealistic, like a real phone video frame.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** 젠주츠 지시 */
export function genjutsuPrompt(plan: Plan): string {
  return [
    "Keep the original video's motion, camera movement, timing and scene cuts exactly.",
    `Replace the people with the Korean people shown in the reference images (${plan.people}) and use the Korean backgrounds from the reference images.`,
    `The product must stay exactly the same: ${plan.product}.`,
    "No text, no captions, no subtitles, no watermarks, no logos.",
  ].join(" ");
}
