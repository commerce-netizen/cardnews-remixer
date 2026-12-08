# 자동 DM — Meta 앱 검수 준비

수강생 누구나(테스터가 아닌 계정) 자동 DM을 쓰려면 Meta 앱 검수로 **고급 액세스**를 받고 앱을 **라이브**로 바꿔야 한다.

- 앱: 돈작가 자동 DM (ID 1822756405675486, 비즈니스 포트폴리오 dys)
- 방식: Instagram API with Unified Login. 로그인 화면에서 'Instagram으로 계속하기'를 고르면 페이스북 없이 연결된다
- 시험 완료: 2026-12-08. @matzip.doduk을 연결하고, 다른 계정이 키워드 댓글을 달면 DM이 오는 것까지 확인

## 1. 해야 할 일 체크리스트 (운영자)

- [ ] **비즈니스 인증**: Meta 비즈니스 설정 › 보안 센터 › 인증 시작. 포트폴리오 dys에 사업자등록증과 사업장 정보를 넣는다
- [ ] **앱 아이콘**: 1024×1024 PNG. 앱 설정 › 기본 설정 › 앱 아이콘
- [ ] **개인정보처리방침 URL**: `https://cardnews-remixer.vercel.app/privacy` (입력됨)
- [ ] **데이터 삭제 안내 URL**: 앱 설정 › 기본 설정 › 사용자 데이터 삭제 › '데이터 삭제 안내 URL' = `https://cardnews-remixer.vercel.app/privacy#instagram-data`
- [ ] **앱 카테고리**: 비즈니스 및 페이지 (또는 메시징)
- [ ] **스크린캐스트 녹화**: 아래 3번 대본대로 1~2분 영상(영문 자막이나 화면 설명이 있으면 좋다)
- [ ] **검수 요청**: 앱 검수 › 권한 및 기능에서 아래 3개 권한의 '고급 액세스 요청' › 2번 설명문 붙여넣기 › 스크린캐스트 업로드 › 제출
- [ ] **승인 후**: 앱 모드를 **라이브**로 전환
- [ ] **돈작가 설정**: `/autodm/settings`에서 모드를 **'모든 회원'**으로 변경

검수 담당자용 테스트 계정 안내(필요하면 검수 양식의 메모란에 적는다):
돈작가 사이트 테스트 로그인 정보, 그리고 '자동 DM을 건 게시물 링크 + 키워드'.

## 2. 권한별 사용 설명 (영문, 검수 양식에 그대로 붙여넣기)

### instagram_basic

> Our app (Donjakga Photo Generator, https://cardnews-remixer.vercel.app) lets Instagram creators set up automatic DM replies to comments on their own posts. We use instagram_basic to read the connected professional account's ID, username, name and profile picture, so we can show which account is connected on the "Account management" screen. We also use it to list the account's own posts (media ID, thumbnail, caption, timestamp) so the user can pick which posts the automation applies to. We do not store the post list. We only keep the selected media IDs.

### instagram_manage_comments

> We use instagram_manage_comments for two things. First, we receive the `comments` webhook for the connected account, so we can check whether a new comment on the user's post contains a keyword the user chose (for example "guide"). Second, when there is a match and the user turned on the "public reply" option, we post one short reply under that comment (for example "We sent it to your DM! 😊") via POST /{comment-id}/replies. We never reply to the account's own comments. Comment text is processed in memory and not stored. We only keep the comment ID to avoid sending twice.

### instagram_manage_messages

> When a comment matches the user's keyword, we send one private reply to the commenter using POST /{ig-id}/messages with `recipient: { comment_id }`, which is Instagram's private-reply feature. The message text and an optional link button are written by the account owner in our editor, typically a link to a free guide the creator promised in the post. Only one DM is sent per comment, only in response to that person's comment, and the account owner can turn each automation off at any time. We do not send unsolicited or bulk messages and do not read the inbox.

## 3. 스크린캐스트 촬영 대본 (1~2분)

화면 녹화(맥: Cmd+Shift+5)를 켜고 아래 순서대로 진행한다. 화면에 영문 설명 자막을 넣으면 좋다.

1. **(0:00) 로그인**: `https://cardnews-remixer.vercel.app`에 돈작가 계정으로 로그인한다. 자막: "Creator logs in to Donjakga."
2. **(0:10) 자동 DM 메뉴**: 위쪽 '자동 DM' 탭 › '계정 관리'로 간다. 자막: "Open Auto DM › Account management."
3. **(0:15) 인스타그램 연결**: '인스타그램 연결하기'를 누른다. Meta 화면에서 **'Instagram으로 계속하기'**를 고르고 계정을 선택한 뒤, 권한 화면(프로필·게시물·댓글·메시지)을 천천히 보여 주고 허용한다. 자막: "Connect Instagram professional account via Meta login. Permissions requested: instagram_basic, instagram_manage_comments, instagram_manage_messages."
4. **(0:35) 연결 확인**: 돌아온 화면에 연결된 계정 이름과 프로필 사진이 보인다. 자막: "instagram_basic: connected account info."
5. **(0:40) 자동 DM 만들기**: '새 자동 DM' › 게시물 목록에서 게시물 1개를 고른다(자막: "instagram_basic: list of own posts") › 키워드 `test` › 공개 답글 › DM 문구와 링크 버튼 › '저장하고 켜기'.
6. **(1:00) 다른 계정으로 댓글**: 휴대폰(다른 인스타 계정)으로 그 게시물에 `test` 댓글을 단다. 자막: "Another user comments the keyword."
7. **(1:10) 결과**: 댓글 아래 자동 공개 답글(자막: "instagram_manage_comments: public reply")과, 댓글 단 계정 DM함에 온 메시지와 버튼(자막: "instagram_manage_messages: private reply to the comment")을 보여 준다.
8. **(1:25) 끄기·연결 해제**: 자동 DM 토글을 끄는 것과 '연결 끊기'를 보여 준다. 자막: "Owner can turn off or disconnect anytime. Token is deleted on disconnect."

## 4. 참고

- 연결을 끊으면 저장한 토큰을 즉시 지운다(`disconnectAccount`). 개인정보처리방침 7항 `#instagram-data`와 내용이 같다
- 검수 전(개발 모드)에는 앱 역할(관리자·개발자·테스터)이 있는 계정만 연결하고 DM을 받을 수 있다
