# 자동 DM (인스타 댓글 → 자동 DM)

사진 생성기와 **완전히 분리된 폴더**에만 있는 기능. 켜기/끄기는 관리자 화면 `/autodm/settings` (꺼짐 / 관리자만 / 모든 회원). '끄기'면 탭·화면·웹훅이 전부 멈춘다. `autodm_settings` 표가 없으면 자동으로 꺼진 상태.

| 위치 | 하는 일 |
|---|---|
| `app/autodm`, `components/autodm` | 화면: 자동 DM 목록·만들기 / 계정 관리(인스타 연결·끊기) |
| `app/api/autodm/*` | 연결(connect·callback), 게시물 목록, 자동 DM 저장 |
| `app/api/webhooks/instagram` | 인스타 '새 댓글' 알림 받기 → 키워드 맞으면 답글 + DM |
| `lib/autodm/*` | 인스타 API, 저장소, 매칭 엔진 |
| `supabase/autodm.sql` | 새 표 3개(autodm_*) — 기존 표는 안 건드림 |
| `components/SiteNav.tsx` | 기존 파일 중 유일한 수정: 켜져 있으면 '자동 DM' 탭 1개 추가 |

## 켜는 순서 (1회, Vercel 설정 변경 없음)

1. **Supabase** SQL Editor에 `supabase/autodm.sql` 붙여 넣고 Run (표 4개 + 설정 1줄, 처음엔 '관리자만')
2. **Meta 개발자 앱** (developers.facebook.com → 앱 만들기 → 사용 사례 'Instagram에서 메시지 및 콘텐츠 관리')
   - `/autodm/settings` 화면의 리디렉션 URL·웹훅 URL·확인 토큰을 그대로 Meta 앱에 적기, 웹훅 필드 **comments** 구독
3. `/autodm/settings` 에 Instagram 앱 ID·시크릿 저장 → 관리자 계정으로 시험 → '모든 회원'으로 열기

**주의 — 수강생 전체가 쓰려면 Meta 앱 검수 필요:** 검수 전(개발 모드)에는 Meta 앱에 '테스터'로 추가한 인스타 계정만 연결된다.
수강생 전원이 쓰려면 위 3개 권한 '고급 액세스' 앱 검수(+비즈니스 인증)를 통과해야 한다. 검수 영상은 연결 → 자동 DM 만들기 → 댓글 → DM 도착 흐름을 찍으면 된다.

## 동작

- 연결: 인스타 로그인(페이스북 페이지 불필요, 프로페셔널 계정만) → 60일 토큰을 암호화(KEY_ENCRYPTION_SECRET)해 저장, 만료 10일 전 자동 연장
- 댓글 알림 → 고른 게시물(또는 모든 게시물) + 키워드(비우면 전부) 맞으면 → 공개 답글(선택) + 비공개 답장 DM(글 + 링크 버튼 1개)
- 같은 댓글 중복 알림·내 댓글은 무시. 실패하면 목록 카드에 '최근 발송 실패: 이유' 표시
- 인스타 규칙: 댓글 하나당 DM 1번, 댓글 7일 안에만

## 로컬 시험

`AUTODM_MOCK=1 NEXT_PUBLIC_ENABLE_AUTODM=1 npx next dev` → 가짜 계정·게시물, 실제 발송 없음(서버 로그에 `[autodm:mock]`).


## 다음 올릴 게시물 · 아무 댓글 (2026-12-27)
- **어떤 게시물**: `next`(다음 올릴 게시물, 새로 만들 때 기본) / `specific` / `all`.
  `next`로 켜면 서버가 `armedAt`(켠 시각)을 남기고, 댓글 알림이 올 때 그 계정의 최근 게시물 중 `armedAt` 뒤에 올라온 **가장 이른** 게시물에 붙인다 → `specific` + `mediaIds=[그 게시물]` + `boundAt`. 끄면 대기 해제, 다시 켜면 그때부터 다시 기다림.
- **어떤 댓글**: `matchMode` = `any`(아무 댓글이나, 기본) / `keywords`. 예전 저장분(matchMode 없음)은 키워드가 있으면 `keywords`, 없으면 `any`로 읽는다.
