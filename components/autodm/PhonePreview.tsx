"use client";

import type { AutomationConfig } from "@/lib/autodm/types";

/** 받는 사람 화면 미리보기 — 고치는 즉시 바뀐다 */
export default function PhonePreview({ c, username }: { c: AutomationConfig; username: string }) {
  const me = username || "내 계정";
  const initial = me.slice(0, 1).toUpperCase();
  return (
    <div className="adm-phone" aria-label="받는 사람 화면 미리보기">
      <div className="adm-phone-top">
        <span className="adm-ava">{initial}</span>
        <b>{me}</b>
      </div>
      <div className="adm-phone-body">
        <div className="adm-comment">
          <span className="adm-ava sm">팬</span>
          <div>
            <b>follower_1</b> {c.matchMode === "keywords" && c.keywords[0] ? c.keywords[0] : "좋아요 😍"}
            {c.reply && (
              <div className="adm-comment-reply">
                <span className="adm-ava sm me">{initial}</span>
                <div><b>{me}</b> {c.reply}</div>
              </div>
            )}
          </div>
        </div>
        <div className="adm-divider">댓글을 남기면 바로 이 DM이 가요</div>
        <div className="adm-bubble me">
          <p>{c.dmText || "보낼 DM 내용"}</p>
          {c.buttonTitle && <span className="adm-bubble-btn">{c.buttonTitle}</span>}
        </div>
      </div>
    </div>
  );
}
