# platform 모듈

## 하는 일
모든 모듈이 쓰는 공통 기반. DB 연결, 기반 클래스, 오류, 요청자(Actor), 이벤트와 outbox, 변경 신호(`/api/stream`), 서버 상태 확인.
파일 저장(blobs), 보관 형식(archive), 플러그인, 알림(콘솔 머리줄 · 알림 설정 · 브라우저 푸시). AI 일거리는 task 모듈이 맡는다.
**비즈니스 규칙을 두지 않는다.** 세션·글 같은 단어가 여기 코드에 나오면 잘못 들어온 것이다.

## 소유 데이터
스키마 `platform`: blobs, idempotency, notifications, notice_settings, push_subscriptions, desk_uses, outbox, plugins, plugin_settings, security_events (모인 오류 error_marks는 2026-12-16에 Moida 고치기와 함께 지웠다)
DB 함수: `platform.uuid_v7()`, `platform.forbid_update_delete()` (모든 모듈의 테이블이 씀)

## 데이터 묶음
- 플러그인(plugins + plugin_settings, `plugin/`): `PluginState`는 열쇠가 이름이고 version 칸이 없어 `BaseEntity`로 두 표의 행(`platform.tables.ts`)을 들고, `PluginRepository`가 늘 덮어쓴다 (ON CONFLICT). 비밀값은 암호화된 칸으로만 들고 View에는 채워졌는지(`isSet`)만 나간다. 목록은 Query가 보는 사람에 맞는 View를 고른다 (주인과 서버 자신 `PluginListView`, 그 밖 `PluginSummaryListView`)
- 서버 상태(`health/`): 표가 아니라 DB 카탈로그를 읽는다. 누구에게나 DB를 읽어 본 뒤 답하고, 방문자는 status만(`HealthView`), 주인과 서버 자신은 확장 · 마이그레이션 · 표 수까지(`HealthDetailView`)
- 알림(notifications, `notice/`): 무엇을 알리는지 모른다 (종류 · 이름 · 등급 · 제목 · 본문 · 주소는 알리는 쪽). 모듈은 `onModuleInit`에서 `NoticeCatalog.define(new NoticeKind(…).from(이벤트들, 만들기).settledOn(이벤트들, 묶음 키))`로 등록하고,
  `Outbox.listen`이 이벤트를 쓰는 같은 트랜잭션에서 `NoticeCatalog.onEvents` → `Notices.post`(경로가 off면 안 남김, 같은 `group_key`의 안 읽은 알림은 바꾸고 `push_sent_at`을 비움) · `Notices.settle`(끝난 일의 알림 읽음, `keep`과 data가 같은 것은 둔다). `Notices.once`는 같은 묶음 키 · 같은 data를 남긴 적이 있으면 읽었어도 다시 남기지 않는다. `NoticeKind`의 `hint`는 설정 화면의 이름 아래 한 줄.
  이벤트 없이 남기는 알림도 종류는 등록한다 (설정 화면에 보이게). 읽기 `api/notifications`(최근 30개 · 안 읽은 수), 읽음 `api/notifications/read`. 주인만
- 알림 설정(notice_settings, `NoticeSettings`): 공간마다 한 줄, 없으면 기본값. 묶음 간격 · 조용한 시간 · 시간대 · 종류별 경로(push · center · off). `api/notice-settings`(주인만, 종류 목록은 `NoticeCatalog`에서)
- 멈춘 이벤트(outbox의 `failed_at`, `failed-event/`, 리팩토링 R1): 에이전트가 8번 실패한 이벤트를 멈출 때 같은 트랜잭션에서 알림 `platform.event.failed`(즉시, 묶음 키 `event-failed` 하나: `FailedEvent.notice`)를 남긴다. 읽기 `api/events/failed`(`FailedEventQuery`, 최근에 멈춘 50개), 다시 시도 `api/events/:id/retry`(`FailedEventService`: `FailedEvent.retry`가 멈춘 것만 시도 0 · `failed_at` NULL · 지금으로 돌리고, 같은 트랜잭션에서 에이전트를 깨우고(`Outbox.poke`), 공간에 멈춘 것이 더 없으면 알림을 읽음으로). 관리자는 자기 공간, 명령줄(`pnpm run events`, `SystemActor`)은 모두. 실패를 저절로 작업 실패로 바꾸지 않는다: 다시 시도해서 성공하면 어긋난다. 받는 쪽은 두 번 불려도 결과가 같아야 한다는 규칙이 있어 처음처럼 다시 넘긴다
- 보안 기록(security_events, `security/`, 2026-11-15): 무엇의 사건인지 모른다 (종류 · 내용은 기록하는 모듈이). `SecurityLog`는 `Notices`처럼 부르는 쪽의 연결을 받아 한 줄을 남기고, 1분 안의 같은 공간 · 종류 · 곳 · 내용이면 `count` · `last_at`만 올린다 (새 줄이면 true: 알림을 한 번만 보내게). 거부된 접근은 `DomainErrorFilter`가 `/api` · `/mcp` · `/oauth`의 401 · 403 · 429에서 `SecurityLogService.record`로 남긴다 (기다리지 않고, 실패는 서버 로그. 401은 토큰 · 쿠키를 내민 요청만, 모듈이 사건으로 남긴 오류는 `DomainError.recorded`로 건너뜀). 읽기 `api/security/events`(주인만, `SecurityEventQuery`, 공간을 모르는 사건도 함께), 90일 지난 줄은 `SecurityLogPurgeJob`(하루)이 지운다. 비밀번호 · 토큰 · 쿠키 값은 어디에도 넣지 않는다
- 브라우저 푸시(push_subscriptions, `PushSubscription`): 구독은 알려진 푸시 서비스의 https 주소만 (`MOIDA_PUSH_EXTRA_ORIGINS`는 시험 · 직접 운영하는 서비스). `phone`은 휴대폰인가 (NULL = 모름, 바로 보낸다). `api/push`(키 · 구독 · 끄기 · 보내 보기, 주인만).
  보내기는 `NoticePushJob`(마감 작업, 리팩토링 2단계: `Notices.post` · 알림 설정 저장이 `Notices.PUSH_JOB`을 깨우고, 남은 알림은 조용한 시간이 끝날 때 · 다음 묶음 시각(`NoticePolicy.nextAt`)에 다시 본다): 짧은 트랜잭션에서 공간의 안 다룬 알림을 `SKIP LOCKED`로 잠그고 `NoticePolicy`가 정한 뒤 `push_sent_at`을 적고, 트랜잭션 밖에서 `PushGateway`가 보낸다 → 결과를 적는다(404 · 410이나 다섯 번 실패면 구독을 지움). 
  내가 있는 곳으로만 (2026-12-31, docs/허브.md 5p-9): 휴대폰은 `DeskUses`(표 desk_uses, 쓰는 쪽은 hub)와 `DeskUsePolicy`가 정한 때까지 미루고 `desk_sent_at`만 적는다. 늘 모든 기기로 보낼 종류는 `NoticeKind.everywhere()`. 켜진 컴퓨터 브라우저와 휴대폰이 둘 다 있을 때만 미룬다. 서버가 뜰 때 `NoticePushService.restarted`
  암호화 · VAPID는 `base/web-push.ts`(`WebPush`), 키는 서버 키에서 (`derive('web-push-vapid')`)

## 공개 API (`index.ts`)
- 기반 클래스: `BaseService` · `EntityService` · `BaseQuery` · `BaseRepository` · `TableRepository` · `BaseEntity` · `TableEntity` · `BaseRequest`(+`RequestFields` · `VersionInput`) · `BaseGateway` · `BaseTool`
- 코어의 쿼리 도구 (`base/table-query.ts`, 2026-11-08): 조건 규칙(`Rule`)으로 표 하나를 읽고 쓴다. `TableReader`(`rows` · `row` · `exists` · `pageOf`)는 `BaseQuery`가, `TableWriter`(+ `insertRows` · `updateRows` · `deleteRows`)는 `BaseRepository`가 상속한다. 같은 모양은 한 번만 SQL로 만들어 기억한다. 그 기능만의 쿼리는 각 모듈이 `this.sql`로. 모듈은 `drizzle-orm`을 직접 가져오지 않는다
- 기능 패키지: 동작(`Operation` · `Read` · `Command`, `Work`), 입구(`PackageController` · `PackageService` · `PackageTool`), 흘려보내기 `EventStream`(플러그인 API 0.18, 2026-11-29: 동작이 돌려주면 `PackageController`가 SSE로 열어 둔다. 받는 쪽이 앞의 사건을 가져간 뒤에만 `next`를 부른다), 패키지의 생성된 표가 쓰는 `TableColumns` (객체설계 12장). 임대 확인 `Leases` · `LeasedWork`(플러그인 API 0.3, 대상 0.4, 지시 0.5, 관리자 지시 `ownerText` 0.7. 0.8은 `Actor.runTask` · 결과의 `outcome: continue`): 일을 빌려 주는 모듈이 확인하는 길을 등록하고 패키지는 `work.leased(id)`로 묻는다 (platform은 누가 등록하는지 모른다). (실행 기록의 자리 `Leases.forRecord` · `RunRecordTarget` · `registerSettled`는 2026-12-09에 작업 세션과 함께 지웠다)
- `Database`, `Sql`·`Row`(라이브러리 타입 별칭), `Actor`와 `OwnerActor`·`DeviceActor`·`AgentActor`·`ApprovedActor`·`SystemActor`·`VisitorActor`. 첫 줄 가드 `AgentActor.require`(작업 토큰, 공간 · 에이전트 id가 채워진 타입, 아니면 403 agent) · `SystemActor.require`(서버 자신, 아니면 403 system), 2026-12-09. `SameSiteGuard`(`http/`): 쿠키로 쓰는 쓰기를 같은 사이트에서 온 것만 받는다. `MemberActor`(O5a 2026-12-23): 관리자가 아닌 로그인한 사람. `ownerId`(관리자는 null) · `assertPerson()` · `assertOwns(ownerId)`(403 `not_mine`), 기기 · 작업 토큰도 그 사람의 id를 든다. MCP 도구는 `BaseTool.team`이 true일 때만 관리자가 아닌 사람의 토큰에 보인다. `CrossSiteEntry`(`http/cross-site-entry.ts`, 2026-12-06 G1): 다른 사이트에서 넘어와도 쿠키를 보는 GET 입구의 표시 (account의 `ActorGuard`가 읽는다). 로그인 흐름에만 단다.
  권한은 `assertCan(권한)`(기기·에이전트가 받은 권한. `Actor.AGENT_OUT`은 받은 권한이 아니라 작업 토큰이면 통과: 2026-11-21부터 모든 에이전트가 비공개를 읽는 같은 에이전트라 가르지 않는다), 관리 일은 종류로 묻는다: `assertOwner()`(주인만), `assertOwnerOrSystem()`(주인과 명령줄·에이전트: 플러그인, 서버 키 교체, 복원).
  `runTask()`: 작업 토큰이면 그 작업의 id, 아니면 null (플러그인 API 0.8, 2026-11-21: 에이전트가 부른 패키지 도구를 지금 일에 묶는다, browser-tabs의 `browser_press`). `mayRead(id)` · `hasReadGrants()`: 작업 토큰에 함께 봉인한 id 하나씩의 읽기 허락 (`AgentActor`의 `reads`). 권한이 아니라 id로 하나를 읽을 때만 본다 (무엇의 id인지는 모른다)
- 같은 트랜잭션에 들어가는 것: `Outbox`(이벤트, 변경 신호, 에이전트 깨우기. `wake(이름)`: 이벤트 없이 마감을 바꾸는 쓰기가 그 마감 작업을 깨운다 (신호 `due:<이름>`). `Outbox.listen`: 이벤트를 쓰기 전에 같은 트랜잭션에서 부르는 듣는 쪽, 지금은 알림과 account의 보안 기록 둘), `ChangeSignal`(내용 없는 신호), `Idempotency`(같은 request_id는 한 번만, 부른 사람마다의 자리는 `forActor`), `Notices`(콘솔 알림, 변경 신호 `platform.notification`), `SecurityLog`(보안 기록, 2026-11-15)
- `Trace` (리팩토링 R1): 지금 하는 일의 추적 번호 (`AsyncLocalStorage`). `HttpSetup`이 본문을 읽은 뒤 요청 번호 안에서 다음 단계를 부르고, `Outbox.publish`가 `trace_id`에 적고, 에이전트가 그 번호 안에서 받는 쪽을 부른다 (반복 · 마감 작업은 실행마다 새 번호). 추적 번호 하나에만 쓴다
- `HostGate` (스토어 3-0에서 시작, 앱 도메인 · 공통 앱 도메인은 2026-12-05 S9에 앱과 함께 없앴다): 기본 도메인. account가 시작할 때 `registerSite(사이트 주소 · 공간 읽기)`로 등록하고, `HttpSetup`이 본문 읽기 전에 거는 미들웨어가 모든 요청에 `request.siteSpaceId`(기본 도메인의 공간)를 적는다 (search의 가입 · 약관 · `ReaderGuard`). `siteSpaceId()`: 요청 없이 기본 도메인의 공간 (웹소켓 업그레이드). `siteOrigin`: 기본 도메인의 출처 (task의 OAuth 돌아올 주소). 30초 기억하고, 사이트 주소를 바꾼 account가 `stale()`로 바로 다시 읽게 한다
- `HttpSetup` · `RequestTrace` (리팩토링 6단계): 서버와 시험이 같은 HTTP 설정(`MoidaApp.api`가 건다). 맨 앞에서 요청 번호(UUIDv7, 들어온 `X-Request-Id`는 믿지 않음)를 붙여 응답 머리글로 돌려주고, 응답이 끝나거나 끊길 때 한 줄을 남긴다 (번호 · 메서드 · 쿼리 없는 경로 · 상태 · 걸린 시간 · 요청자 종류 · MCP 도구, 건강 확인의 2xx와 러너가 몇 초마다 되풀이해 묻는 도구(`BaseTool.polled`: `next_jobs`, 기능 패키지는 목록 파일 도구의 `"polled": true`)의 성공은 빼고, 5xx는 오류 등급. 2026-11-26). 본문은 JSON 512KB, 그대로(Buffer) 받는 본문은 사이트 로고(`…/logo`, 10MB)뿐이다 (결과물 파일은 받는 쪽이 흘려 읽는다. 글의 사진 · 앱 아이콘 · 앱 표의 그림 · 앱 코드 zip · 앱 함수의 웹훅은 2026-12-05 S9에 없앴다). 알 수 없는 오류는 `DomainErrorFilter`가 `RequestTrace.fail`로 스택을 번호와 함께 남기고 500 `internal` + 번호로 답한다. MCP 입구는 `McpEndpoint.handle`의 `McpTrace`(부른 것 · 알 수 없는 오류)로 같은 로그에 잇는다. `McpEndpoint`의 여섯째 인자 gate(선택, `(actor, tool, args) => Promise<void>`)는 도구의 `handle` 바로 앞에서 불리고, 던지면 그 호출은 도구 오류로 끝난다 (task의 에이전트 훅 before_tool, 2026-12-04)
- `CollabHub` (`base/collab-hub.ts`, 2026-12-05): 같이 쓰기의 웹소켓 길 `/api/collab`. Hocuspocus · ws · yjs를 가져오는 유일한 파일. 문서 이름은 `<종류>:<id>`, 종류를 가진 모듈이 `registerDocs(종류, 열기)`로 등록하고 열기는 `CollabDoor`(readOnly · load · store)를 돌려준다(막으려면 `DomainError`, 화면은 그 code를 받는다). 요청자는 `MoidaApp`이 `attach(서버, 요청자 읽기)`로 붙일 때 account `ActorGuard.upgradeActor`(쿠키, 출처 확인)로 업그레이드마다 한 번 정한다. 쓰는 중 상태는 2초 묶음(늦어도 10초)으로 마지막에 고친 사람의 문으로 저장하고, 내려갈 때 남은 저장을 끝낸다. 한 프로세스 안에서만 이어진다. 20초마다 요청자를 다시 확인해 끝났으면 4003 `revoked`로 닫는다 (`base/still-allowed.ts`의 `watchAccess`. SSE는 `http/open-stream.ts`의 `openStream`이 같은 일을 한다: 새 흘려보내기는 이것으로 연다. DB를 읽지 못한 때는 열어 둔다, 2026-12-25). 지금 종류는 drive의 문서(`drive:<파일 id>`) 하나
- `SocketGate` (`base/socket-gate.ts`, H1 2026-12-17): 웹소켓 입구. HTTP 서버의 업그레이드를 경로마다 나눈다 (`MoidaApp`이 `attach(서버, { cookie, bearer })`로 붙인다: 쿠키는 account `upgradeActor`, Bearer는 `upgradeDevice`). 길마다 요청자를 정하는 법이 하나다. `route`는 연결을 스스로 다루는 쪽(같이 쓰기), `channel(경로, via, 열기)`는 JSON 길: 연결마다 `SocketChannel`(message · closed)을 만들고 메시지는 차례로, 20초 ping · 40초 pong이 없으면 끊고, 256KB까지. ping마다 요청자를 다시 확인해 권한이 끝났으면 4003으로 닫는다 (2026-12-23). 열기가 `DomainError`를 던지면 `refused { code }` 뒤 4003으로 닫는다. ws를 가져오는 곳은 이 파일과 `CollabHub`뿐. 지금 JSON 길은 hub의 `/api/hub` 하나
- `ChangeStream`: Postgres LISTEN 연결 하나(`Listener`)로 변경 신호를 나눠 준다. SSE와 긴 폴링이 쓴다. 신호는 깨우기용이고 내용은 늘 테이블에 있다
- `SecretRotation`: 서버 키 교체. 비밀값을 가진 모듈이 `register`로 다시 잠그는 방법을 등록. 바이트(파일 저장소의 잠근 내용)는 `SecretBox.resealBytes`(지금 키로 열리면 null, 옛 키로만 열리면 새 키로 다시 잠근 바이트, S1f 세션 원본)
- `SensitivePolicy` · `Redaction`: AI가 보낸 글이 판이 되기 전에 비밀값(토큰 · 키 · 비밀번호 값)을 `[비밀 3f2a]`로 바꾼다(`@moida/secrets`. 새 모양은 거기에 더한다, docs/비밀가리기.md). 개인정보는 `[지움: 종류]`로. 모양만 보고, 어느 칸을 지울지는 쓰는 모듈이 정한다 (지금은 vault 스크랩의 읽은 글). `scrub(칸, 글, personal)`의 personal이면 개인정보(전화번호 · 이메일 · Luhn이 맞는 카드 번호 · 주민등록번호)도 마스킹한다: 켜던 곳(에이전트 실행의 기록)은 2026-12-09에 지웠고 지금 켜는 곳은 없다
- `NoticeCatalog` · `NoticeKind`: 알림 종류 등록 (7단계). 등급은 `NoticeKind.IMMEDIATE` · `DIGEST` · `LOG`
- `CoreWorkers`: 코어 모듈의 이벤트 받기 · 반복 작업 · 마감 작업 등록 (`on`, `every`, `due`, `expect`). 마감 작업은 `BaseDueJob`(다음에 깰 시각을 돌려준다, 리팩토링 2단계): 에이전트는 쉬는 동안 DB를 조회하지 않고 신호와 마감 타이머(`WorkScheduler`)로만 깬다. 들을 때마다(처음 · 끊겼다 다시) outbox와 모든 마감 작업을 한 번씩 돈다. 이벤트 하나를 받는 처리기가 여럿이면 하나가 실패해도 나머지는 돌고, 다시 시도할 때는 `outbox.done_by`에 없는 처리기만 돈다 (2026-12-25)
- `OutboxClaims`(`worker/`): 이벤트 빌리기 · 돌려놓기의 SQL. 남긴 차례대로 넘기고, 에이전트가 뜰 때 앞 에이전트가 빌린 채 끝난 것을 바로 되돌린다. 에이전트가 하나만 뜬다는 전제다
- 다 쓴 기록 지우기(`SpentRecordPurgeJob`, 2026-12-25): 처리한 이벤트 · `idempotency`를 30일 뒤에. `Idempotency`의 답을 30일 넘게 기대는 코드를 만들지 않는다
- `ArchiveQuery` · `ArchiveController`(`GET api/archive.zip`, 관리자만, 2026-12-09에 vault에서 옮김): 보관 형식 파일 묶음. 내용을 가진 모듈이 `onModuleInit`에서 `register`로 자기 파일을, `registerRestore`로 복원을 등록한다. `zip(actor)`은 `ArchiveDownload`(크기 · 흐름)를 돌려준다: 큰 파일은 `ArchiveFile.stream(경로, 크기, 열기)`로 넘기면 `ZipStream`이 열 때 읽는다 (W5). 옛 백업(2026-12-05 S9 전)의 `blog/` · `community/` · `assets/` 파일과 옛 `vault/` 파일(2026-12-09 전) · `search/`(2026-12-06 전) · `workshop/` 파일(2026-12-16 전)은 읽되 등록한 복원이 없어 건너뛴다
- `BackupService` · `BackupQuery` (`backup/`, 2026-12-25): 전체 백업의 기록만. 백업 · 되돌리기는 서버 밖의 `scripts/backup.sh` · `restore.sh`가 하고(docs/설치.md 7장) 끝나면 `moida-admin backup done <바이트>`로 한 줄 적는다. 새 볼륨에 원본을 두면 두 스크립트에도 더한다
- `EventCatalog` (리팩토링 R3c): 이벤트 목록. 모듈마다 `<모듈>.events.json`(주제 → `fields`(`이름?`은 없어도 됨) · 다른 곳이 내면 `from`)을 `onModuleInit` 첫 줄에서 `define`한다. `Outbox.publish`가 내보내기 전에 `check`(모르는 주제는 오류, 칸이 다르면 개발 · 시험은 오류 · 운영은 경고), `PlatformModule.onApplicationBootstrap`이 `CoreWorkers.patterns()`와 알림 종류의 주제를 `unknownPatterns`로 보고 틀리면 시작하지 않는다. 시험이 자기만의 주제를 내려면 그 모듈 이름으로 `define`한다 (`task.probe.*`). 경계 검사(8)가 주제의 모듈 이름 · `from` · 플러그인 목록 파일의 `event:` 무늬를 맞춘다
- `PluginSources` · `PluginSource` (플러그인 API 0.25, 2026-12-02 Moida 2 찾기): 출처 장부에 남기기. 장부를 가진 모듈(task)이 기록을 한 번 `register`하고, `PackageService`가 `uses`에 `source`가 있는 패키지의 동작에 부른 사람(작업 토큰, `actor.runTask()`)과 연결을 묶어 `work.noteSource`로 준다 (작업 토큰이 아니면 아무것도 남지 않는다). platform은 장부가 무엇인지 모른다
- `SourceTier` (`source/`, 2026-12-02): 주소의 출처 등급(official · primary · press · community · unknown)을 도메인 규칙 파일 `source-tiers.json` 하나로 정한다 (task의 출처 장부 · 출처 검사가 쓴다). 상태 없음
- `PluginApprovals` (플러그인 API 0.21, 2026-11-30): 기능 패키지가 스스로 닫은 대상의 기다리는 결재 거두기. 결재를 가진 모듈(task)이 거두기를 한 번 `register`하고, `PackageService`가 쓰기 동작의 `work.withdrawApprovals`로 같은 트랜잭션에 묶어 준다 (에이전트의 이벤트 명령도 `OutboxWorker`가 같은 것을 넘긴다). 취소뿐이다. task가 거두기 창구(`PluginApprovalDesk`)를 한 번 `register`한다. 돌려보내기 `work.sendBackApprovals`(0.31, AI PR 검토)는 0.38(2026-12-16)에 지웠다
- `ProjectRepos` (`directory/project-repos.ts`, 2026-12-07 GitHub 연결을 대화로): 프로젝트에 저장소 잇기. 프로젝트를 가진 모듈(task)이 `register({ here, link })`로 한 번 등록하고, `PackageService`가 `uses`에 `project:repo`가 있는 패키지의 동작에 `work.projectHere()`(읽기 · 쓰기, 작업 토큰의 일이 가리키는 프로젝트)와 `work.linkProjectRepo(공간, 프로젝트, 저장소, replace)`(쓰기 트랜잭션에서만, 플러그인 API 0.35)로 준다. platform은 프로젝트가 무엇인지 모른다. `open`(`work.openProject`, API 0.43)은 그 저장소의 프로젝트를 주고 없으면 만든다
- `ChatFollows` (`directory/chat-follows.ts`, 2026-12-23 O6a): PR의 CI 실패와 리뷰 의견(2026-12-24 O6b)을 세션에서 이어 고치기. 세션을 가진 모듈(task)이 `registerTurns`(자리 · 회차 · 알림), 앱을 가진 모듈(hub)이 `registerPushes`(올리기 · 거두기)로 한 번씩 등록하고, `uses`에 `chat:follow`가 있는 패키지의 쓰기 동작이 `work.follow`로 같은 트랜잭션에서 쓴다 (플러그인 API 0.40). `onDevice`(API 0.42)는 그 앱이 켜진 컴퓨터의 관리자 작업인지 본다 (앱에서 여는 PR, docs/허브.md 5d-4)
- `Credentials` (`directory/credentials.ts`, 2026-12-06 M1, docs/MCP.md 11장): 바깥 서비스의 자격. 자격을 가진 모듈(task)이 종류마다 `register(종류, { token, adopt })`로 한 번 등록하고, 플러그인은 `PluginContext.credential(종류)`(목록 파일 `uses`의 `credential:<종류>`, 플러그인 API 0.30)로 부를 때마다 `token(spaceId)`를 묻는다. 목록 파일의 `moved`(옛 설정 키 → `credential:<종류>`)는 `PluginService.adoptMoved`가 서버가 시작할 때 `adopt`로 넘기고 그 설정을 지운다. 등록이 없으면 토큰도 없다
- `TeamPeople` (`directory/team-people.ts`, 2026-12-23 A1): 공간의 사람 이름. 사람을 가진 모듈(account)이 한 번 등록하고 session이 `of(actor)`로 `TeamNames`(이름 붙이기 · 이름으로 찾기)를 받는다. 메일은 주고받지 않는다
- `WallClock` (`base/wall-clock.ts`, 2026-12-11): 시간대의 벽시계 (`assertTimeZone` · `read`(년 · 월 · 일 · 시 · 분 · 요일) · `instant`(그 시간대의 날짜 · 분 → 시각, 서머타임) · `dayOf`). task의 `SchedulePolicy`가 쓴다. `Intl`만
- `ShareLink` (`base/share-link.ts`, 2026-12-13): 로그인 없이 여는 공유 링크의 토큰. `new ShareLink(주소 앞부분, 용도)`로 만들고 `path(box, id)`가 `<앞부분><id>.<HMAC>`을, `idOf(box, 토큰)`가 서명을 보고 id를 돌려준다(틀리면 null). 열쇠는 `SecretBox.derive(용도)`라 용도가 다른 링크끼리 바꿔 쓰지 못하고, 서버 키를 바꾸면 옛 링크는 닫힌다. 토큰은 저장하지 않는다 (task `output-share` · drive `share`)
- 모듈 사이를 잇는 등록부(`Leases` · `PluginApprovals` · `SettingKinds` · `HostGate` · `ProjectRepos` · `ChatFollows` · `Credentials` · `CollabHub`)는 누가 주고 누가 묻는지 `modules.json`의 `lookups` · `registries`에 적고 경계 검사가 코드와 맞춰 본다 (2026-11-19, 객체설계 9장). 새 등록부는 `scripts/module-links.mjs`의 `REGISTRIES`에 메서드를 적는다
- 코어 스키마 목록 `Database.MODULE_SCHEMAS`: 상태 확인의 표 수 · 기능 패키지가 못 쓰는 이름. 서버 이미지에 `modules.json`이 없어 여기 두고 경계 검사가 맞춰 본다
- `SettingKinds` · `SettingKind` · `SettingShape` (`setting/`, 2026-11-15 D): 대화로 바꾸는 설정의 등록부. 설정을 가진 모듈이 시작할 때(`<모듈>-settings.ts`) 설정 하나를 `register`한다: 모양(`<X>Edit.SETTING`: 동작 · 칸 · 대상 id · one · name · version 여부 · 굵은 칸 · 펼칠 목록형 칸)과 읽기(`read` · `current`) · 미리 해 보기(`rehearse`) · 적용(`apply`), 필요하면 `normalize` · `bodyOf` · `labelOf`. task가 `get_settings` · `propose_setting` · 승인 뒤 적용(`SettingApplyHandler`)에서 찾는다. 읽기 · 미리 해 보기는 `SettingActor`(task가 제안자를 확인한 뒤 만든다, 모듈은 첫 줄에서 `SettingActor.spaceOf`), 적용은 `ApprovedActor`(`SettingOutcome.spaceOf`). `SettingChangeInput`: 제안과 승인 이벤트가 같은 모양 (version 없는 설정은 `assertUnchanged`로 제안 때 본 값과 비교). `SettingOutcome.settle`: 결재마다 한 번 적용하고 `<모듈>.setting.changed`를 남긴다 (`topicOf`). platform이 등록하는 것: 알림 설정(`NoticeSettingsEdit`), 플러그인 설정(`PluginEdit`, 켜진 것의 비밀이 아닌 칸만, 줄은 모두 굵게) — `PlatformSettings`
- `CapabilityRegistry` · `BaseCapability` · `CapabilityGate` (`capability/`, Moida 2 S1, docs/운영.md 8.1): 능력 등록부. 능력을 가진 모듈이 `onModuleInit`에서 `register`(이름 · 효과 · 권한 · 입력 모양 · `input` · 바로 하는 `run` 또는 승인을 거치는 `target` + `runApproved`), task(부르기 `CapabilityService` · 승인 뒤 실행 `CapabilityApprovedHandler`)와 mcp(도구 만들기 `CapabilityTool`)가 묻는다. 문은 선언한 효과에서 `CapabilityGate`가 정한다(grant → 관리자 승인, publish · deploy · send · delete · outbound → 승인, tune → 알림, 나머지 바로): 선언한 쪽이 승인을 피하지 못한다. 등록할 때 선언이 문과 맞는지 본다. platform은 능력이 무엇을 하는지 모른다
- `LibraryQuery` · `LibraryInput` · `LibraryRow`: 보관함 (2차 5단계, `api/library`, 주인만). 종류를 가진 모듈이 `onModuleInit`에서 `register(종류들, (actor, filter) => 행들)`로 자기 읽기를 등록하고(같은 종류를 두 번 등록하면 오류), platform은 종류를 모르는 채 시간 · id 내림차순으로 합쳐 30개씩 자른다. 줄의 `place` · `placeId`는 놓인 곳(블로그 메뉴)이다. 모듈의 읽기는 `BaseQuery.libraryWindow`로 같은 기간 · 커서 조건을 쓴다
- `FindQuery` · `FindInput` · `FindHit` (`find/`, 2026-12-12): 찾기 (`GET api/find` 주인, MCP `find` 작업 토큰 `FindTool`, 도구 목록 `PlatformTools` · 글은 `platform.tools.ko.json`). 내용을 가진 모듈이 `onModuleInit`에서 `register(종류들, (actor, input) => 찾은 것들)`로 자기 찾기를 등록하고, 찾기는 `FindQuery.spaceOf(actor)`로 공간을 받는다(주인 · 작업 토큰만). 조건 · 조각은 `BaseQuery.foundIn` · `foundAround`, 종류마다 `input.perKind`개. 지금 종류: file(drive) · chat · output(task) · scrap(vault)
- `LibraryTrashService` · `TrashLibraryInput`: 보관함 일괄 지우기 (2026-11-23, `POST api/library/trash`, 주인만, 100개까지). 종류를 가진 모듈이 `onModuleInit`에서 `register(종류들, (actor, ids) => 지운 수)`로 자기 지우기를 등록한다 (결과물은 휴지통, 스크랩은 바로 지움). 등록하지 않은 종류는 `skipped`로 돌려준다. 같은 줄은 한 번만 넘기고, 이미 휴지통에 있으면 세지 않는다
- `ArchiveRestoreService`: 빈 Moida에 복원 (`preview` · `apply`). 입구는 zip 하나(`pnpm run restore`). 관리자와 `SystemActor`만 부른다
- `ArchiveTable` · `ArchiveTableSet` · `ArchiveTableSpec` · `ArchiveRow` (W5, 2026-12-06): 표를 JSON 행 그대로 보관하는 모듈의 몫. 내보내기는 `ArchiveTable.file(경로, 행들)`(줄마다 한 행), 복원은 `ArchiveTableSet`을 상속해 표 목록(이름 · 표 · 이름표 · 열쇠 · space_id 여부 · 묶음 안 참조)만 적는다: 모르는 파일 · 같은 열쇠 · 묶음에 없는 id를 가리키는 칸은 읽을 때, 표에 없는 칸은 넣을 때 멈춘다. 넣기는 `jsonb_populate_recordset` 10만 줄씩 (지금은 drive · session)
- `ArchivePart`(모듈의 복원 몫), `ArchiveRecord`(보관 파일의 앞부분·항목 읽기), `ArchiveBlob`, `ArchiveReport`(개수와 알림)
- `BlobStore`: 내용 주소 파일 저장소 (`Blob`). 트랜잭션 밖에서 부른다. 큰 파일은 `saveStream`(받으며 크기 · 해시를 세고 한도 · 해시가 틀리면 아무것도 남기지 않음), 디스크 여유는 `freeBytes`
  - 지우기: 모듈은 파일을 값으로만 가리켜 DB가 지켜 주지 않는다. 파일을 가리키는 칸을 가진 모듈은 `onModuleInit`에서 `registerUse([칸], (actor, hashes) => 쓰는 해시)`로 등록하고, `BlobSweepJob`(6시간마다)이 아무도 쓰지 않는 7일 지난 파일만 지운다. 같은 해시의 저장 · 지우기는 advisory 잠금으로 겹치지 않고, 다시 저장하면 `created_at`이 새로 된다. `blob-sweep.api.test`가 DB의 `*blob_hash` 칸이 모두 등록됐는지 본다. (코드를 지운 스키마의 파일을 지키던 `RetiredBlobsQuery`는 그 스키마와 함께 2026-12-09에 지웠다)
- `FileSniff`: 파일 앞부분으로 형식 알아보기 (account의 로고, task의 결과물)
- `ZipFile`: 라이브러리 없이 zip 만들기 (node:zlib). AI 도구(ChatGPT · Claude)에 올릴 스킬 묶음 (보관 형식은 W5부터 `ZipStream`)
- `ZipStream` · `ZipPart` (2026-12-06): 흘려 쓰는 zip (압축 없음, 파일마다 뒤 표시에 CRC · 크기). 큰 파일은 `open()`으로 열 때 읽어 메모리에 올리지 않는다. `sizeOf`로 Content-Length를 미리 센다. 4GB · 파일 65535개 아래만
- `ZipReader` · `ZipLimits`: 믿을 수 없는 zip 읽기. 개수·크기 한도, 위험한 이름 거절, CRC 검사. 넘치면 `TooLarge`
- 오류: `DomainError`와 단계별 하위 클래스(끝난 링크는 `Gone` 410, `because(까닭)`: 화면이 가를 까닭을 응답의 `reason`에 싣는다, 검색 S3의 `consent_required` · `login_required` · `quota_exceeded`), `DomainEvent`(`text(이름)`: 내용의 글자 칸 하나, 아니면 null. 받는 쪽이 typeof를 다시 적지 않는다, 2026-12-09), `CurrentActor`(Controller 인자 데코레이터)

## DB 연결
- 프로세스(server · worker · 명령줄)마다 풀 하나, 최대 10개 (`Database`). LISTEN은 듣기마다 전용 연결 하나(`Listener`, server의 `ChangeStream`, worker의 outbox). 끊기면 1 · 2 · 4 … 30초 간격으로 될 때까지 다시 듣고 그때마다 `onReady`로 놓친 것을 메운다 (라이브러리의 `sql.listen`은 한 번만 다시 시도하고 실패를 삼켜 쓰지 않는다). web · runner는 DB에 닿지 않는다
- 연결마다 시간 제한 (`Database.LIMITS`): 잠금 대기 5초, 쿼리 30초, 트랜잭션을 연 채 쉬기 60초. 앞의 둘은 입구(REST 필터 · MCP)에서 `Busy`(503 `busy`)가 되고 러너는 busy면 같은 요청을 다시 보낸다. 쉬다 끊긴 트랜잭션은 우리 코드의 버그라 500으로 둔다
- 시간 제한 없는 트랜잭션(`unlimitedTransaction`)은 복원 쓰기 한 곳만. 새로 쓰기 전에 일을 나눌 수 있는지 먼저 본다
- 트랜잭션은 짧게: 안에서 외부 호출 · AI 응답 · 파일 저장(`BlobStore`)을 기다리지 않는다. 긴 폴링 · SSE는 트랜잭션 밖에서 LISTEN 신호로 기다린다
- 일 빌리기는 `SKIP LOCKED`, 잠그는 순서는 모듈 규칙대로 (task: 작업 → 결재 → 에이전트), 줄이 없을 수도 있는 자리는 advisory 잠금(`pg_advisory_xact_lock`, 트랜잭션이 끝나면 풀림)

## 내보내는 이벤트 / 받는 이벤트
칸의 원본은 `platform.events.json` (모듈마다 같다: 아래 표 · 목록은 뜻을 적고, 칸은 그 파일이 정한다).

`platform.setting.changed { approvalId, outcome, error? }` (승인한 알림 · 플러그인 설정 바꾸기의 결과, 2026-11-15 D. task의 `ApprovalResultHandler`가 결재를 끝낸다). 알림 메일 `platform.notice.sent`(2026-11-26)는 2026-12-16에 email 플러그인과 함께 지웠다 / 없음. 대신 `Outbox.listen`으로 모든 이벤트를 쓰는 트랜잭션 안에서 보고, 모듈이 등록한 종류의 알림을 남긴다 (`NoticeCatalog.onEvents`)

## 써도 되는 모듈
없음. platform은 다른 모듈을 모른다.

## 지켜야 할 것
- 외부 라이브러리는 `base/` 안에서만 가져온다. 새 라이브러리는 docs/객체설계.md 10장 순서로 제안하고 승인받은 뒤 넣는다
- 기반 클래스는 얇게: 모든 하위 클래스가 똑같이 하는 일만 넣는다
- 기반 클래스의 동작을 바꾸면 `base/base.test.ts`에 테스트를 더한다
- 같은 트랜잭션에 들어가야 하는 기능(outbox 등)은 호출한 쪽의 `Sql`(트랜잭션)을 받는 클래스로 만든다
- 쿠키는 `Cookies`로만 쓴다: 늘 HttpOnly · SameSite=Lax, Secure는 요청이 https(앞단 프록시의 X-Forwarded-Proto, trust proxy)이거나 `MOIDA_WEB_URL`이 https면 (웹 보안 S2). 개발(http://localhost)에서는 붙이지 않는다. 그때(https)는 이름도 `__Host-<이름>`이다 (3-5, 2026-11-27: 공통 앱 도메인 같은 하위 도메인이 Domain=<사이트>로 같은 이름을 심어 덮지 못하게). 읽기는 `__Host-` 이름을 먼저, https면 그것만. 모듈은 앞머리 없는 이름(`moida_session` 등)만 안다
- 복원은 모듈을 한 트랜잭션에 묶는 유일한 곳이다: 실패하면 Moida이 비어 있는 채로 남아야 해서다. `ArchiveRestoreService`가 트랜잭션을 열고 모듈은 자기 스키마에만 쓴다. 이벤트는 남기지 않는다
- 복원의 잠금은 두 가지다: 복원끼리는 advisory 잠금, 빈 곳 확인은 모듈이 표를 잠근다 (`ArchivePart.existing`)
- 푸시는 트랜잭션 밖에서 보낸다. 보내기 전에 다룬 것으로 적는다 (많아야 한 번: 두 번 울리는 것보다 빠지는 것이 낫고, 알림 센터에는 남는다)
- 푸시 주소는 알려진 서비스만 받는다: 아무 주소나 받으면 서버가 주인 대신 내부망에 요청하는 길이 된다

## 하지 말 것
- 다른 모듈 import
- 특정 모듈에만 필요한 기능을 기반 클래스에 넣기
- 기반 클래스를 거치지 않고 다른 모듈이 라이브러리를 쓰게 내보내기
