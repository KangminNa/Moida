# community 모듈

## 하는 일
스토어 3단계 커뮤니티 ([docs/스토어.md](../../../../../docs/스토어.md) 11장, 인터페이스 11.5): 앱 도메인의 방문자가 메일 인증코드로 스토어 계정을 만들고(2026-11-26, 공간에 하나) 앱마다 참여해 글 · 댓글을 쓰고 신고한다.
관리자 계정(account)과 표 · 쿠키 · 권한을 나눈다 (원칙 10: 회원은 관리자가 아니다). 3-1a: 회원 · 가입 · 로그인 · 세션. 3-1b: 글 · 글 버전 · 댓글 · 쓰기 규칙. 3-1c: 신고 · 임시 가림 · 관리자 결정 · 차단 · 비밀번호 초기화 · 알림.
화면(3-2, 스토어 11.6)은 웹이 이 API로 그린다: 목록 · 글은 앱 코드의 템플릿에 웹이 `me` · `topics` · `topics/:id`를 앱 도메인으로 읽어 채우고, 가입 · 로그인 · 글쓰기 · 댓글 · 신고는 앱 도메인의 고정 화면 `/_/…`, 관리는 앱 관리의 커뮤니티 탭. 응답 모양은 웹이 view의 `toJSON` 반환 타입으로 쓴다 (`toJSON(): object`로 적지 않고 안쪽 view는 `.toJSON()`으로 펼친다)

앱 플랫폼 (스토어 12장, 2026-11-22)부터 이 모듈은 "앱의 회원 쪽 전체"다: 회원은 선언서(`moida.json`)에 `members`를 적은 모든 앱이 받고(Lookups `member-app`), 앱이 선언한 표의 데이터(`data/`)도 여기 있다. 글 · 댓글 · 신고는 선언서에 `community`를 적은 앱만(`community-app`, 2026-11-28: 앱 종류 `apps.kind = community`가 아니라 선언서로 정한다. 옛 커뮤니티 종류 앱은 blog가 시작할 때 선언서에 켠다).

- `data/`: 앱 데이터 (스토어 12.4). 앱마다 Postgres 스키마 `app_<앱 id 16진 32자>`에 선언한 표가 실제 표로 생긴다. 열린 표 · 칸 · 규칙의 목록은 `community.app_tables`(`AppTable`: 값 검사 `checked` · 조건 `filterOf` · 정렬 `assertSortable` · 한도).
  공개하는 표 (2026-12-01, 선언 `"publish": true`, 블로그도 앱 중 하나): 실제 표에 `status`(draft · published)를 붙이고 회원 쪽 정책이 읽기는 공개한 줄만, 넣기 · 고치기는 임시까지 허락한다. 회원 · 함수의 고치기는 줄을 다시 임시로(`AppTable.edited`), 설정 제안 · 관리자의 넣기도 임시. 공개는 `AppRowPublishService`만: 관리자의 `PATCH api/community/admin/:appId/data/:table/:id/status`(`setStatus`)와 승인 `app.row.publish`(능력 `AppRowPublishCapability`, Moida 2 S1: MCP `app_row_publish { request_id, row_id, note? }`, 대상은 줄 id · 줄의 버전 `revision`, 공간의 공개하는 표에 있는지 `AppDataQuery.assertPublishable`, 승인되면 task가 `runApproved`를 부르고 승인한 버전 뒤에 고친 줄은 공개하지 않는다). 에이전트는 MCP `app_rows`(`AppRowsTool` → `AppDataQuery.forTool`, write, 기본 임시 줄만)로 줄을 고른다.
  블로그 → 앱 (Moida 2 S5a, docs/운영.md 10장): 공개하는 표에는 `published_at`(처음 공개한 때, 내려도 남음, `AppTableRepository.setStatus`)과 `revision`(줄의 버전: 넣을 때 1, 공개 범위 · 때 말고 칸이 바뀔 때마다 +1, 값은 트리거 `community.app_row_revision`만 정한다, 2026-12-03)도 붙는다. 선언 `"history": true`면 고치기 · 지우기 전 모습을 앱 스키마의 `<표>__history`에 추가만 한다(트리거 `community.app_row_history`, SECURITY DEFINER: 회원 쪽 역할은 기록 표에 권한이 없다, 끄면 트리거만 거둔다 `ensureHistory`), 읽기는 관리자 `GET api/community/admin/:appId/data/:table/:id/history`(`AppRowQuery.history`). 선언 `"feed": { title, summary?, path }`(공개하는 표, 앱마다 하나)면 `GET api/community/feed/:appId`(`AppFeedController` → `AppRowQuery.feed`, 누구나 · 보이는 앱만 Lookups `app`, 공개한 줄 20개)가 웹의 RSS가 된다. 방문자 읽기 `GET api/community/rows/:appId/:table`(S5b, `AppRowQuery.publicList`, 누구나 · 보이는 앱만 · 누구나 읽는 표(read anyone)만 · 회원 쪽 역할로 읽어 공개하는 표는 공개한 줄만): 기본 도메인의 격리된 앱 화면이 웹의 `/<앱>/_/rows`를 거쳐 `moida.from(표)`로 읽는 길. 에이전트의 임시 줄 쓰기는 능력 `app.row.save`(`AppRowSaveCapability` → `AppRowSaveService`, MCP `app_row_save { request_id, app_id, table, row_id?, values }`, 효과 write: 공개하는 표에만 · 공개한 줄은 고치지 못함 · 글자 칸의 비밀값을 지움 `SensitivePolicy` · 같은 request_id는 처음 줄 `Idempotency`), 새 줄은 만든 일을 `community.app_row_tasks`에 남긴다(`AppTableRepository.noteTask`, 대화의 결과 카드가 Lookups `task-rows`(제목) · `task-row-revisions`(버전)로 찾는다). 표 이름에는 `__`를 쓰지 못한다
  맞추기: `blog.app_code.shown`(`AppTablesHandler`) → `AppDataService.apply`가 없는 스키마 · 표 · 칸을 더하고 정책(`moida_read` · `moida_insert` · `moida_update` · `moida_delete`)을 다시 건다 (`AppTableRepository.ensure`). 지우는 DDL은 없다: 선언에서 빠진 표는 닫기만 한다(`open = false`, 줄은 남는다).
  회원 쪽 `api/community/data/:table`(`AppDataController`, 앱 도메인 · `MemberGuard`): 읽기 · 넣기 · 고치기 · 지우기. 쿼리는 트랜잭션 안에서 `moida.member`(회원 id) · 5초 제한 · `SET LOCAL ROLE moida_app`을 정한 뒤 돈다(`AppTableRepository.asMember`): 규칙(`anyone` · `member` · `owner` · `admin`)은 DB의 행 수준 보안이 거른다. 이 뒤에는 community의 다른 표를 읽지 못하므로 회원 확인은 그 앞에서 한다.
  관리자 `api/community/admin/:appId/data`(표 목록 · 줄 읽기 · 넣기 · 지우기) · `…/export`(`tables.json` · `schema.sql` · `data.sql` · `members.json`의 zip). 역할을 바꾸지 않는다.
  남은 데이터 (2026-11-23, 나눔 2026-11-27): `AppDataQuery.heldMembers` · `heldRows`가 앱마다 회원 수 · 앱 데이터 줄 수를 세어 Lookups `app-members` · `app-rows`로 준다 (관리자만, 없는 앱은 빠짐). blog가 앱을 지우기 전에 묻는다: 회원이 있으면 지우지 않고, 줄은 관리자가 내보낸 뒤 함께 지우기(`withData`)를 골랐을 때만 지운다. 지운 앱은 `AppRemovedHandler`(`blog.app.changed`의 deleted)가 `AppDataService.dropApp`으로 앱 스키마(`DROP SCHEMA … CASCADE`)와 `app_tables` 줄을 지운다 (서버 자신만, 두 번 받아도 같다). 앱이 살아 있는 동안에는 지우는 DDL이 여전히 없다.
  보관 형식 (Moida 2 S5 남은 일): 관리자 · 에이전트가 쓰는 열린 표(write admin)마다 `community/apps/<앱 id>/<표>.json`(선언 + 줄, `AppDataArchiveQuery`, 늘 비공개 쪽), 복원은 `AppDataRestore`(blog 다음, 같은 트랜잭션에서 `ensure` 뒤 줄을 id째 넣음, 선언은 `AppTableDeclared`로 다시 검사). 회원이 쓰는 표는 싣지 않는다
  에이전트의 넣기는 설정 바꾸기 제안 `app_data`(`AppDataService.SETTING` · `rehearseSetting` · `applySetting`, `community-settings.ts`가 등록, 승인 뒤 반영: 원칙 7). 넣기만 한다.
- `function/`: 앱 함수 (2026-11-28, [docs/앱함수.md](../../../../../docs/앱함수.md), 원칙 11). 앱의 서버 코드는 여기서 돌지 않는다: 서버는 부를지 정하고 함수 칸(`FunctionRunnerGateway` → `apps/functions`의 `POST /invoke`)에 맡긴다.
  묶음 `AppFunctionSet`(`app_functions`, 앱마다 한 줄: 보이는 버전의 함수 · outbound · 비밀 이름 · 코드 해시 · 스케줄의 다음 때)은 `blog.app_code.shown`(`AppFunctionsShownHandler` → `AppFunctionService.apply`)으로 맞추고, 지운 앱은 `AppFunctionsRemovedHandler`가 지운다. 비밀값 `AppSecret`(`app_secrets`, 서버 키로 잠금, 관리자만 · 선언한 이름만, `SecretRotation` 등록 `community.app_secrets`). 호출 기록 `AppFunctionCall`(`app_function_calls`, 추가만, 값 · 비밀값 없음, 30일: `AppFunctionCallTrimJob`).
  부르기 `FunctionCallService`: 앱 화면 `POST api/community/fn/:name`(`MemberGuard`, call 규칙 `AppFunctionSet.callable`, 회원이면 그 회원으로) · 콘솔 시험 `POST api/community/admin/:appId/functions/:name/run` · 웹훅 `POST api/fn-hooks/:appId/:name`(본문 그대로, `HttpSetup`이 256KB raw) · 스케줄(`AppFunctionDueJob`, 마감 작업 `community.functions`) · 앱 데이터 이벤트(`community.app_data.changed` → `AppDataChangedHandler`). 호출마다 비밀값을 풀고 호출 토큰(`FunctionToken`: `SecretBox.pack`, 용도 `app-fn:<앱>`, 시간 한도 + 15초)을 만들어 트랜잭션 밖에서 칸에 맡기고 기록을 남긴다. 칸에 닿지 못하면 `refused`.
  함수 칸 쪽 입구 `api/fn/*`(`FunctionGateController`, `FunctionGuard` → platform `FunctionActor`, 기본 도메인에만): 코드 파일(`files/:hash`, 그 앱의 지금 코드만) · 나갈 주소(`egress`, fn-egress가 묻는다) · 데이터(`data/:table`, `AppDataQuery.fnList` · `AppDataService.fnInsert` · `fnUpdate` · `fnDelete`: 회원이 부른 호출은 회원 쪽과 같은 규칙 · `asMember`, 앱 자신이면 관리자의 쓰기처럼 `asApp`(역할 그대로 · 5초)). 함수의 쓰기는 앱 데이터 이벤트를 남기지 않는다 (고리 막기). 모듈(`modules/:plugin/:action`, 2026-11-29, `FunctionModuleService` → `FunctionModuleGateway` → platform `PackageService.callNamed`): 묶음의 `modules`(보이는 버전의 moida.json `modules`에 적은 플러그인 이름, `blog.app_code.shown`의 `modules`)에 있어야 하고(`AppFunctionSet.assertModule`, 아니면 404), 켜진 플러그인의 목록 파일 `api`에 있는 방문자 동작만 그 앱(`appId`)으로 돈다. 회원 쪽 넣기 · 고치기는 듣는 함수가 있을 때만(`AppTableRepository.listened`, 같은 모듈의 `app_functions`를 읽기만) 이벤트를 남긴다: 역할을 바꾼 뒤라 `asServer`(RESET ROLE)로 돌아가 outbox에 쓴다
  관리 `GET api/community/admin/:appId/functions`(`AppFunctionQuery.ofApp`, `AppFunctionsView`: 값 없이 `hasSecret`만) · `PUT`/`DELETE …/secrets/:name`
- `account/`: 스토어 계정 (2026-11-26). `Account`(공간에 하나: 메일 · 아이디 · 비밀번호 해시 · 공통 약관 동의 · 정지 · 탈퇴) · 로그인(`AccountSession`, `moida_member` 쿠키, 계정과 그 앱 도메인을 가리켜 앱에 참여하기 전에도 열림).
  규칙: 메일 `EmailAddress`(platform, 소문자로, 공간에서 하나) · 아이디 `LoginId`(영문 소문자로 시작하는 4~20자, 운영자 · 서비스로 보이는 아이디 막기, 공간에서 하나) · 둘 다 바꾸지 않고 옮겨 온 옛 계정의 빈 칸만 한 번 채운다(`setLoginId` · `setEmail`) · 비밀번호 `MemberPassword`(아이디 · 메일의 @ 앞 · 닉네임과 같은 값 막기, `passwordNames`) · 정지(`suspended_until`, 무기한은 `Account.FOREVER`)면 로그인 403 · 세션이 요청자로 안 된다 · 탈퇴(`leave`)는 메일 · 아이디 · 해시 · 마지막 접근을 지우고 모든 로그인을 끝낸다.
  `AccountMailService`: 가입 코드(`sendJoinCode`, 공통 약관이 공개 전이면 409, 가입한 메일이면 코드 대신 안내 메일) · 가입(`join`, 코드 확인 → 계정 + 이 앱 참여(`Member.enter`) + 첫 세션을 한 트랜잭션에, 약관은 `TermsConsent`) · 비밀번호 다시 정하기(`sendResetCode` · `resetPassword`, 모든 로그인 끝냄) · 옛 계정의 메일 등록(`sendEmailCode` · `setEmail`). 코드 열쇠 · 시도 제한은 공간마다. `AccountService`: 로그인(메일이나 아이디) · 비밀번호 바꾸기 · 아이디 정하기 · 계정 탈퇴(계정 → 모든 회원 잠그고 `Member.leave` · `Account.leave`) · 로그아웃 · 마지막 접근 · 관리자의 정지 · 풀기. `AccountQuery`: 관리 목록. `AccountRepository`: `load` · `lock`의 첫 값은 공간 id, 세션 넣기 · 끝내기, 마지막 접근은 계정과 그 앱의 회원에 함께.
  소식 메일 수신 동의 (2026-11-27): 가입(`newsMail`, 선택) · 내 정보(`PUT account/news`)가 `Account.setNews`로 `news_agreed_at`을 적고 `community.account.news { accountId, agreed }`(메일 주소 없음)를 남긴다. 탈퇴도 동의를 지우고 알린다. 메일 플러그인이 받아 받는 사람 목록을 맞추고, 주소는 Lookups `news-address`(`AccountQuery.newsAddresses`, 서버 자신에게만, 동의한 탈퇴 전 계정)로 묻는다. 플러그인의 해지 링크로 끊으면 `plugin.email.unsubscribed { accountId }` → `NewsUnsubscribedHandler` → `AccountService.newsUnsubscribed`(이벤트 없이 동의만 지움)
  공통 앱 도메인 (2026-11-27, platform `HostGate.appsHost`): 그 도메인의 회원 쿠키는 모든 앱이 함께 쓴다. `MemberQuery.actorFor(token, appId, shared)`는 그 도메인으로 온 요청이면 세션의 앱(`account_sessions.app_id`)과 상관없이 계정을 받고 회원은 지금 앱의 것을 찾는다. 스토어 가입(`StorePlace`)도 그 도메인에서 열린다.
  앱 없는 로그인 (2026-11-27, `StoreSessionController`: `GET api/store/me` · `POST api/store/login` · `POST api/store/logout`): 공통 앱 도메인에서만(`SharedPlace`, 아니면 404). `AccountService.sharedLogin`이 앱의 로그인과 같은 규칙 · 시도 제한으로 앱 없는 세션(`account_sessions.app_id` NULL)을 연다. 그 세션은 공통 도메인에서만 통하고(`actorFor`의 shared) 앱마다의 도메인에서는 통하지 않는다. `MemberQuery.sharedMe`가 쿠키로 계정을 읽는다 (회원은 늘 null). `MemberGuard`는 앱 없는 공통 도메인 요청의 쓰기도 같은 세 겹으로 보고, 쿠키가 있으면 앱 없는 요청자(`MemberActor`의 `appId` null, `MemberQuery.sharedActorFor`)를 만든다 (2026-11-28).
  앱 없는 계정 일 (2026-11-28, `StoreAccountController`: `api/store/password/code` · `password/reset` · `PATCH me/password` · `PUT account/news` · `POST account/leave`): `SharedPlace`(`appId` null)를 `AccountService` · `AccountMailService`의 같은 메서드가 받는다 (`MemberPlace | SharedPlace`). 앱 이름이 필요한 메일은 사이트 주소(`HostGate.siteHost`)로. 앱 참여가 필요한 일(닉네임 · 앱에서 나가기)과 옛 계정의 빈 칸 채우기는 앱에서만
  스토어에서 가입 (2026-11-26, `StoreJoinService` · `StoreJoinController`): 기본 도메인의 가입 화면(웹 `/join`)이 `api/store/join/code` · `api/store/join` · `GET api/store/terms/:kind`를 부른다. 계정만 만들고(`Account.create`, 앱 참여 · 세션 없음) 로그인하지 않는다: 기본 도메인에 회원 쿠키를 두지 않는 규칙 그대로. 공간은 HostGate가 기본 도메인 요청에 적는 `siteSpaceId`(`StorePlace`, 앱 도메인이면 404). 코드 · 약관 · 아이디 · 비밀번호 · 시도 제한 규칙은 앱의 가입과 같다
  `api/community`(`AccountController`): `join/code` · `join` · `login` · `password/code` · `password/reset` · `logout` · `PATCH me/password` · `PUT account/login-id` · `POST account/email/code` · `PUT account/email` · `POST account/leave`. 관리 `api/community/admin/accounts`(`AccountAdminController`: 목록 · 정지 · 풀기)
- `member/`: 앱의 회원(`Member`) = 계정의 앱 참여(`account_id`, 앱마다 하나). 닉네임 `Nickname`(2~20자 · 운영자로 보이는 이름 막기 · 겹침 열쇠, 7일에 한 번) · 가입 대기 `Member.JOIN_WAIT_MS` · 앱마다의 차단(`blocked_until`)이면 `assertActive`가 403 · 앱 약관 동의 버전(앱이 공개했을 때만) · 나가기(`leave`: 연결 · 닉네임 · 차단 메모 · 마지막 접근을 지움, 줄은 남는다).
  `MemberService`: 참여(`enter`, 로그인한 계정, 공통 약관에 아직 동의하지 않은 계정은 함께 동의) · 닉네임 바꾸기 · 이 앱에서 나가기(계정 비밀번호 확인) · 알림 메일 받기(`notify`, 2026-11-29).
  회원 알림 메일 (2026-11-29, 원칙 7의 예외): 회원이 가입 · 참여(`notifyMail`) · 내 정보(`POST me/notify { on }`)에서 이 앱의 알림 메일 받기를 켜면 `Member.setNotify`가 `notify_mail_at`을 적고 `community.member.notify { appId, memberId, on }`(주소 없음)를 남긴다. 나가면 꺼진다. 주소는 Lookups `member-address`(`MemberQuery.notifyAddresses`, 서버 자신에게만)로 메일 플러그인이 보낼 때만 묻는다. 해지 링크로 끊으면 `plugin.email.notify_off { appId, memberId }` → `NotifyOffHandler` → `MemberService.notifyOff`(이벤트 없이 끔).
  앱 소식 메일 받기 (2026-12-01, 원칙 7 그대로): 가입 · 참여(`appNewsMail`) · 내 정보(`POST me/app-news { on }`)에서 켜면 `Member.setAppNews`가 `news_mail_at`을 적고 `community.member.news { appId, memberId, on }`(주소 없음)를 남긴다. 나가면 꺼진다. 주소는 Lookups `member-news-address`(`MemberQuery.newsAddresses`, 서버 자신에게만). 메일의 그만 받기로 끊으면 `plugin.email.app_news_off` → `AppNewsOffHandler` → `MemberService.notifyOff(…, true)`. 메일 플러그인의 구독자 탭은 회원 이름을 Lookups `member-name`(`MemberQuery.nicknames`, 관리자 · 서버 자신만, 나간 회원 빼고)으로 묻는다 (2026-12-01).
  `MemberQuery`: 쿠키 → 요청자(`actorFor`: `MemberActor(앱, 회원 | null, 계정)`, 탈퇴 · 정지 계정은 null) · `me`(`{ account, member, csrf }`). `api/community`(`MemberController`): `me` · `enter` · `PATCH me` · `me/notify` · `me/leave`. 가입 · 로그인 · 참여 화면은 웹의 고정 화면(3-2, `/_/enter`)
  `me`의 `csrf`는 회원 쿠키가 있으면 로그인이 끝났어도 그 쿠키의 값이다: 쿠키를 실은 쓰기는 이 값이 있어야 해서(MemberGuard), 끝난 로그인의 쿠키가 남은 브라우저(비밀번호 초기화 · 30일)도 다시 로그인 · 가입한다
- `topic/`: 글(`Topic` + 추가만 하는 버전 `topic_revisions`). 제목 · 본문이 바뀔 때마다 버전 하나, 쓴 회원의 지우기는 상태 `deleted`(내용 · 버전은 남는다, 원칙 2). 상태 `hidden`(가림: `hidden_by` reports · owner) · `removed`(관리자가 내림)는 `Moderation`의 규칙 (`Topic.decide` · `hideByReports`, 댓글도 같다). 쓰기 규칙은 `WriteLimits`(가입 대기는 `Member.assertCanWrite`, 시간 · 하루 한도, 링크 수, 같은 본문 24시간): 쓰기 트랜잭션에서 쓴 회원의 행을 먼저 잠그고 DB에서 센다.
  `api/community/topics`(`TopicController`): 목록(보이는 글, 최근부터 30개, `cursor`는 마지막 글 id) · 글 하나(보이는 댓글 200개까지 함께) · 쓰기 · 고치기 · 지우기. 읽기는 누구나(`TopicQuery`), 작성자는 닉네임만, 내 글 · 댓글이면 `version`
- `comment/`: 댓글(`Comment`). 보이는 글에만 달고(트랜잭션 전에 `TopicQuery.assertOpen`), 고치지 않는다(1차). `api/community/topics/:id/comments`(달기) · `api/community/comments/:id`(지우기, `CommentController`)
- `report/`: 신고(`Report`, 3-1c). 보이는 글 · 보이는 글의 보이는 댓글 하나에, 한 회원이 한 번(DB 부분 유일 색인 → 409), 내 것 422, 시간당 `WriteLimits.REPORTS_PER_HOUR`(429), 차단 403. 대상은 트랜잭션 전에 `TopicQuery.authorOf`로 읽고, 트랜잭션에서 신고한 회원 행을 잠근 뒤 센다. 저장하며 `community.report.added`. `api/community/reports`(`ReportController`, 회원만)
- `moderation/`: 관리 (3-1c). 가림 규칙 `Moderation`(임시 가림 기준 `HIDE_AT` 3명 · 결정 뒤의 상태 · 신고를 닫는 값 · 메모), 결정 기록 `Decision`(+ `decisions` 표, 추가만, 이벤트 `community.content.hidden` · `content.decided` · `member.decided`). `ModerationService`: `hideByReports`(에이전트: `ReportAddedHandler`가 `community.report.added`를 받아 대상을 잠그고 `decided_at` 뒤 서로 다른 회원의 열린 신고를 세어 가림) · `decide`(관리자: 가림 · 되돌림 · 내림, 열린 신고를 닫음) · `block` · `unblock` · `resetPassword`(그 회원의 계정에 임시 비밀번호 `MemberPassword.temporary`, 해시는 트랜잭션 밖, 모든 앱의 로그인을 끝냄, 답 `Member.resetView`에 한 번만). `ModerationQuery`: 관리 읽기(글 · 글 하나 · 신고 · 회원 · 결정 기록, 모든 상태, 쓴 회원의 아이디까지). `api/community/admin/:appId/…`(`ModerationController`, 관리자만, 기본 도메인에서만, 앱은 Lookups `community-app`으로 공간의 회원 글 앱(선언서의 community)인지)
- 신고 검토 (3-3, 2026-11-24, 스토어 11.7): `hideByReports`가 신고마다 검토 일을 요청한다 (`ReviewRequest`: `task.task.requested`, kind `community_review`, requestId는 대상 · 관리자가 마지막으로 정한 때마다 하나, 담당 없음, 지시는 대상 id뿐). 에이전트는 MCP `community_case`(`ReviewQuery.caseOf`: 대상 · 쓴 회원(닉네임 · 지난 가림 · 내림 · 차단 수, 아이디 없음) · 신고(신고한 회원 없음))로 읽고 설정 제안 `moderation`(`ModerationChange`: 글 · 댓글 `state` · `open_reports` 0, 회원 `blocked_until`)을 올린다. 지금 값은 `ReviewQuery.settingNow`, 미리 해 보기 · 승인 뒤 적용은 `ModerationService.rehearseSetting` · `applySetting`(관리자 결정과 같은 `contentIn` · `memberIn`, 기록 `by_kind` approved · by_id 승인한 관리자, 마이그레이션 `community_decision_approved`). `get_settings moderation`은 열린 신고가 있는 대상(`ReviewQuery.queue`). 도구 목록은 `community-tools.ts`(`CommunityTools`, 설명 `community.tools.ko.json`, mcp 모듈이 모은다)
- `terms/`: 약관 (3-4, 2026-11-24, 스토어 11.8). `Term`(추가만 하는 버전, 앱마다 `terms` · `privacy`, 공개된 것은 마지막 버전). `TermsService.publish`(관리자, 본 버전 다음으로만 · 낡으면 409) · `rehearseSetting` · `applySetting`(설정 제안 `terms`, 승인 뒤 · 제안 때 본 본문과 지금 본문이 다르면 실패). `TermsQuery`: 회원 화면(`published`, 없으면 404) · 관리(지금 버전 · 초안 · `ready`) · 가입 확인(`versions`). 초안은 `TermsDraftGateway`(`apps/server/starters/terms/*.md`, `{{app}}`). `api/community/terms/:kind`(`TermsController`, 앱 도메인 · `MemberGuard`) · `api/community/admin/:appId/terms[/:kind]`(`TermsAdminController`)
  약관은 공간의 공통 약관(`space_id`, 2026-11-26: 가입 조건, 계정 행에 동의 버전)과 앱의 약관(공개했을 때만 참여할 때 동의, 회원 행에). 맞춰 보기는 `TermsConsent`. 공통 약관 관리 `api/community/admin/terms[/:kind]`(`StoreTermsAdminController`), 회원 화면 `GET terms/store/:kind`. 나간 회원 · 탈퇴한 계정의 관리 view 아이디는 null, 닉네임 정책은 "탈퇴"를 막는다
- `community-notices.ts`(`CommunityNotices`): 신고로 가림(즉시, 관리자가 그 대상을 정하면 읽음) · 새 신고(묶어서, 앱마다 한 알림). 주소는 앱 관리의 커뮤니티 탭(`/admin/store/<앱>?tab=community`, 화면은 3-2)
- `guard/member.guard.ts`: 커뮤니티 컨트롤러에만 붙는 요청자 정하기. 앱 도메인 요청(platform `HostGate`의 `appId`)에서만 회원 쿠키를 읽어 `MemberActor`로. 쓰기는 cross-site 403 · Origin이 있으면 그 앱 도메인 · 회원 쿠키를 실었으면 `X-Moida-CSRF`(`MemberCsrf`, 서버 키 `member-csrf` HMAC)
- 글 · 댓글 · 신고 API는 앱 도메인의 공개된 회원 글 앱(선언서의 community)에서만: 요청이 온 곳은 `MemberPlace`(앱 id · 출처 · IP, 기본 도메인이면 404), 회원 글 앱인지는 blog가 주는 Lookups `community-app`으로 (아니면 404)

## 소유 데이터
스키마 `community`: accounts, account_sessions, members, topics, topic_revisions(추가만), comments, reports, decisions(추가만), terms(추가만), app_tables, app_table_marks, app_row_tasks(에이전트가 만든 줄과 그 일), app_functions, app_secrets, app_function_calls(추가만, 30일)
스키마 `app_<앱 id>` (앱마다, 실행 중에 생긴다): 앱이 선언한 표. 마이그레이션 · 표 인터페이스에 없고 `AppTableRepository`만 다룬다. 역할 `moida_app`(로그인 없음, 이 스키마들에만 권한)은 마이그레이션이 만든다

## 데이터 묶음
- 계정: accounts + account_sessions (가입은 계정과 첫 세션을 한 저장에, 로그인은 세션 하나를 더하고, 비밀번호를 바꾸거나 정지 · 탈퇴하면 세션을 끝낸다. `AccountRepository`의 `load` · `lock` 첫 값은 공간 id)
- 회원(앱 참여): members (`MemberRepository`의 `load` · `lock` 첫 값은 앱 id). 가입은 계정과 회원을, 계정 탈퇴 · 관리자의 비밀번호 초기화는 계정과 회원을 한 트랜잭션에서 쓴다 (잠그는 순서는 계정 → 회원, 초기화는 회원 → 계정: 결정 기록이 회원에 붙어서)
- 앱 데이터: app_tables + app_table_marks(보인 순서) + 그 앱 스키마의 표 (`AppTableRepository`: `lockApp`으로 앱 단위로 줄 세운다)
- 앱 함수: app_functions + app_secrets (`AppFunctionSetRepository` · `AppSecretRepository`, 지운 앱은 둘을 함께 지운다). 호출 기록: app_function_calls (`AppFunctionCallRepository`, 넣기 · 30일 지난 줄 지우기만)
- 글: topics + topic_revisions. 댓글: comments. 약관: terms. 신고: reports. 결정 기록: decisions. 모두 `load` · `lock`의 첫 값은 앱 id
- 같은 모듈의 묶음 넘나들기 (객체설계 4장 예외): 글 · 댓글 · 신고를 쓰는 `TopicService` · `CommentService` · `ReportService`는 쓴 회원의 행을 `MemberRepository.lock`으로 잠근다 (같은 회원의 쓰기를 줄 세워 한도를 정확히 세려고, 회원 행은 바꾸지 않는다). 잠그는 순서는 회원 → 글 · 댓글 · 신고. `ModerationService`는 결정 하나에 대상(글 · 댓글 · 회원) · 열린 신고 · 결정 기록을 한 트랜잭션에서 쓴다 (잠그는 순서는 대상 → 신고)

## 공개 API (`index.ts`)
`CommunityModule`, `CommunityTools`(MCP 도구 목록, mcp 모듈이 모은다)

## 내보내는 이벤트
칸의 원본은 `community.events.json`.

| 이벤트 | 내용 |
|---|---|
| `community.report.added` | `appId, reportId, reason, topicId, commentId`(둘 중 하나는 null). 회원이 신고함 |
| `community.content.hidden` | `appId, decisionId, reports, topicId, commentId`. 신고가 쌓여 시스템이 임시로 가림 (관리자 즉시 알림) |
| `community.content.decided` | `appId, decisionId, action, topicId, commentId`. 관리자가 글 · 댓글을 정함 (가림 알림을 읽음으로) |
| `community.member.decided` | `appId, decisionId, action, memberId`. 관리자가 회원을 차단 · 풀기 · 비밀번호 초기화 |
| `community.member.notify` | `appId, memberId, on`. 회원이 이 앱의 알림 메일 받기를 켜고 끔 (2026-11-29, 메일 플러그인이 받는다. 주소는 싣지 않는다) |
| `community.account.news` | `accountId, agreed`. 계정의 소식 메일 수신 동의가 바뀜 (2026-11-27, 메일 플러그인이 받는다. 메일 주소는 싣지 않는다) |
| `community.app_data.changed` | `appId, table, op, rowId`. 회원이 앱 데이터의 줄을 넣거나 고침 (그 바뀜을 듣는 앱 함수가 있을 때만, 자기 이벤트: `AppDataChangedHandler`) |
| `community.setting.changed` | 승인된 설정 제안(`app_data` · `moderation` · `terms`)을 반영함 (task가 결재 · 결과 카드에 잇는다) |
| `task.task.requested` (task의 주제) | 신고 검토 일 요청 (`ReviewRequest`, 3-3) |

## 받는 이벤트
- `community.report.added`(자기 이벤트): 대상의 신고를 세어 임시로 가린다 (`ReportAddedHandler`). 두 번 받아도 한 번만 가린다
- `plugin.email.unsubscribed`: 메일의 해지 링크로 끊은 계정의 수신 동의를 지운다 (`NewsUnsubscribedHandler`, 2026-11-27)
- `plugin.email.notify_off`: 회원 알림 메일의 해지 링크로 끊은 회원의 받기를 끈다 (`NotifyOffHandler`, 2026-11-29)
- `blog.app.changed`: 지운 앱(`deleted: true`)의 표 · 앱 스키마를 지운다 (`AppRemovedHandler`, 2026-11-27). 다른 바뀜은 넘긴다
- `blog.app_code.shown`: 보이는 버전이 선언한 표에 맞춘다 (`AppTablesHandler`). 두 번 받아도 같다. 늦게 · 거꾸로 온 사건은 보인 순서(`order` = 앱 줄의 version)로 가린다: 앱마다 마지막으로 맞춘 순서(표는 `app_table_marks`의 `AppTableMark`, 함수는 `app_functions.shown_order`)보다 앞선 것은 넘기고 같은 것은 다시 맞춘다 (`ShownOrder`, 2026-11-29). 버전 번호 `applied_seq`로는 가리지 않는다: 앞 버전으로 되돌리기도 새 보이기다. `order`가 없는 옛 사건은 순서를 남긴 적이 없는 앱에서만 받는다. 같은 이벤트로 함수 묶음도 맞춘다 (`AppFunctionsShownHandler`, 함수가 없는 버전이어도 순서를 남기려고 빈 묶음 줄을 둔다)
- `blog.app.changed`의 deleted: 함수 묶음 · 비밀값도 지운다 (`AppFunctionsRemovedHandler`)
- `community.app_data.changed`(자기 이벤트): 그 표 · 바뀜을 듣는 앱 함수를 부른다 (`AppDataChangedHandler`, 실패해도 이벤트는 끝낸다: 기록에 남는다)

## 써도 되는 모듈
platform. 앱마다 남은 회원 · 앱 데이터는 Lookups `app-members` · `app-rows`로 준다 (blog의 앱 지우기). 소식 메일에 동의한 계정의 주소는 `news-address`로, 알림 메일 받기를 켠 회원의 주소는 `member-address`로 준다 (서버 자신에게만, 메일 플러그인). blog의 앱은 platform `Lookups`로만 묻는다 (`modules.json`의 lookups.asks): `community-app`(공개된 회원 글 앱, 선언서의 community: 글 · 댓글 · 신고) · `member-app`(회원을 받는 공개 앱: 회원 API · 관리) · `app`(앱 데이터). 앱 도메인에서 여는 경로는 `HostGate.openPaths`로 등록한다 (`/api/community` 아래, `admin/`만 빼고 쓰기까지)

## 지켜야 할 것
- 회원 쿠키는 앱 도메인에서만 읽고, Domain 없이 그 도메인에만 둔다. 기본 도메인(콘솔과 같은 출처)에서는 회원 API가 없는 주소와 같다. 예외는 스토어 가입(`api/store/…`, 2026-11-26) 하나: 계정만 만들고 쿠키 · 로그인은 없다
- 회원은 권한이 없다 (`MemberActor.can`은 늘 false, 공간 없음): 다른 모듈의 읽기에는 방문자와 같다. 관리 일은 `assertOwner` 그대로
- 비밀번호는 해시(platform `PasswordHasher`)만 두고 어느 View · 로그에도 싣지 않는다. 해시를 만들고 확인하는 일은 느려서 트랜잭션 밖에서
- 로그인 실패는 늘 같은 문구 · 같은 시간 (없는 아이디도 `verify`가 가짜 값으로 같은 일을 한다): 아이디가 있는지 알려 주지 않는다
- 시도 제한(`AttemptLimiter`)과 인증코드(`VerifyCodes`)는 앱 · 곳(IP, IPv6는 /64)마다 서버 메모리에서만 센다. IP는 저장하지 않는다. 메일은 회원 행에만 두고 탈퇴하면 지운다 (2026-11-26). 앱 도메인 요청의 거절도 보안 기록(IP를 담는다)에 남기지 않는다 (3-4, platform `DomainErrorFilter`)
- 탈퇴한 회원의 지운 값(`left:<id>`)을 어느 화면에도 아이디로 보이지 않는다. 회원 쪽 데이터는 md 보관 형식에 넣지 않는다 (앱 내보내기 · DB 백업)
- 다른 모듈과는 Lookups와 이벤트로만 (나중에 진입점만 다른 컨테이너로 뗄 수 있게, 스토어 11.2)
- 앱 데이터의 SQL에는 `app_tables`에 있는 표 · 칸 이름만 쓴다 (요청의 글자를 이름으로 넣지 않는다, 값은 늘 매개변수로). 회원 쪽 쿼리는 꼭 `asMember` 안에서: 규칙을 코드의 조건으로 대신하지 않는다
- `SET LOCAL ROLE`은 API의 조건 실수를 막는 것이지 임의 SQL을 막지 못한다 (같은 연결에서 역할을 되돌릴 수 있다). 앱 코드 · 회원이 SQL을 보낼 길을 만들지 않는다
- 관리 API는 관리자 쿠키로 기본 도메인에서만 (`admin/`은 `HostGate`가 앱 도메인에 열지 않는다). 회원의 삭제 · 제재는 관리자의 결정으로만 (원칙 7 · 10): 시스템은 신고가 쌓였을 때 임시로 가리기만 한다
- 임시 비밀번호는 저장 · 로그에 남기지 않는다 (응답 한 번). 신고한 회원은 관리자에게만 닉네임으로 보인다

- 앱 함수의 코드를 서버 본체에서 돌리지 않는다 (원칙 11: `node:vm` · `eval` · 동적 import 없음). 비밀값 · 호출 토큰은 View · 로그 · 기록 · 오류 문구에 싣지 않는다

## 하지 말 것
- account · blog 등 다른 모듈 import, 다른 스키마에 SQL
- 관리자 쿠키를 읽거나 회원을 관리자처럼 다루기
