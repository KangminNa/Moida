# 플러그인

코어가 몰라도 되는 기능은 플러그인으로 만든다 (기획서 결정 기록 2026-10-10, 객체설계 12장).
지금 있는 플러그인 (`comments-giscus`는 2026-12-02 Moida 2 S5c에 지웠다: 글 화면이 앱 코드가 되어 꽂을 자리가 없다. `web-search`(Brave 검색 API)는 2026-12-05에 지웠다: 웹 검색은 AI CLI의 내장 검색, 구독 안에서. `sync-github`(보관 형식을 GitHub에 동기화)는 2026-12-06에 지웠다: 백업은 콘솔의 zip(`api/archive.zip`) · 복원은 `pnpm run restore`, 확장 지점 `archive:read` · `archive:restore`도 함께 없앴다): `browser-tabs`(서버 브라우저, 기능 패키지), `code-github`(코드 작업을 내 서버의 Forgejo와 잇기(D3: GitHub는 Forgejo의 push mirror로만, Moida는 GitHub API를 부르지 않는다), 승인 = 머지는 반복 작업 `merge`가 CI를 보고 하고, 반복 작업 `ci`가 승인 카드의 CI · 미리 보기를 남긴다(Moida 2 S2), 기능 패키지), `map`(지도 API 등록 · 장소 · 주소 찾기: 앱 코드의 `moida.map`이 쓴다, 회사 정보는 `providers.json`, 찾기는 서버 키로 `/api/p/map/…`, 콘솔 › 운영 › 지도에 오늘 찾기 횟수 · 한도, 에이전트 도구 `map_geocode`(주소 확인, `AGENT_OUT`), docs/지도.md), `messenger-telegram`(텔레그램 봇으로 대표와 대화, 기능 패키지, 대화 입구 `uses: chat`, 테스트는 테스트용 Bot API로 `apps/server/src/testing/telegram.api.test.ts`), `email`(콘솔의 알림과 "메일로 받기"를 켠 자동화의 결과를 관리자 메일로 · 방문자의 앱 소식 구독(스토어의 `store.after`, 두 번 확인, 관리자가 보내기) · 코어의 인증코드 메일(`uses: mail`, `provideMail`) · 앱 함수의 회원 한 사람 알림 메일(`notify`, 관리자가 켠 앱 · 받기를 켠 회원, 원칙 7의 예외) · 앱 소식 메일(2026-12-01: 앱의 구독자 + 그 앱 소식 받기를 켠 회원, 함수의 `broadcast`는 관리자가 콘솔에서 보내기 · 에이전트의 `mail_app_draft`는 결재 `email.app.send`, 앱마다 하루 한도 · 보내지 않는 시간대 `email.app_mail`) · 받는 사람 목록(2026-12-01: 관리자가 콘솔에서 만든 목록 `email.lists`에 넣고 확인한 사람만, 에이전트는 `mail_lists`로 이름 · 수만 보고 `mail_list_draft` → 같은 결재 `email.app.send`, 주소로 보내는 길 없음) · 앱 구독자 탭(2026-12-01: 앱 관리의 플러그인 탭 `app.tab`, 구독자 + 회원 한 목록 · 사람마다 받는 것 `gets_posts` · `gets_news`(켜기는 본인 확인) · 삭제 · 관리자 직접 보내기 `sends.kind direct`) · 메일 알림 › 사람 탭(2026-12-01: 모든 앱 · 목록 · 가입자 소식의 받는 사람을 사람마다, 주소 바꾸기는 새 주소 확인 뒤 `subscribers.move_*` · 더하기 · 켜기는 확인 메일 · 회원 줄은 끄기만) · 메일 사용량과 하루 · 한 달 상한(`email.usage`) · 모든 메일을 템플릿에 담은 HTML + 글자로(마크다운 본문은 서식으로, `mail-template.ts` · `mail-markdown.ts`), SMTP 465, docs/이메일.md).

## 폴더 하나 = 플러그인 하나

```
plugins/<이름>/
  moida-plugin.json     목록 파일. 여기에 적은 것만 쓸 수 있다
  web/<화면>.tsx         웹 화면 자리에 들어갈 화면 (있을 때만)
  server/plugin.ts      서버 코드 (있을 때만). BasePlugin을 상속한 클래스를 default로
  server/*.test.ts      테스트 (pnpm test가 함께 돌림)
```

## 목록 파일

- `name`: 폴더 이름과 같아야 한다. 소문자·숫자·하이픈
- `version`: 1.2.3, `moida`: 지원하는 플러그인 API 범위 (지금은 `">=0.1"`)
- `settings`: 설정 항목. `label`, `type`(`text`(한 줄)·`textarea`(여러 줄, 2026-11-29)·`secret`·`select`·`boolean`·`url`(`https://호스트[:포트]`만, 경로 · 쿼리 · 사용자 정보 없이, 개발용 `http://localhost` · `127.0.0.1`만 예외, 2026-11-29)), `required`, `help`, `default`, `options`(select), `public`.
  설치 마법사·관리 화면의 칸이 이것으로 만들어진다. 값은 DB(`platform.plugin_settings`)에 저장되고, `secret`은 서버 키로 암호화된다.
  `public: true`인 값만 웹으로 내려간다 (비밀값은 공개할 수 없다)
- `guide`: 쉬운 말 안내 (2026-11-26). `does`(하는 일) · `setup`(설정 순서), 한 줄 300자 · 12줄까지. 콘솔의 플러그인 카드에 보이고, 켜면 허락하는 기술 목록(`uses`)은 "자세히"로 접힌다. 새 플러그인은 꼭 적는다
- `web`: 화면 자리 → 파일. 지금 자리는 `post.after`(글 아래), `store.after`(스토어 화면 아래: 공개 앱의 주소 · 이름, 메일 링크의 `mail` · `token`)
- `client`: 앱 라이브러리(`moida.js`)에 붙이는 것 (2026-11-28). `provides`는 이 플러그인이 주는 이름(`moida.<이름>` · `<moida-이름>`, 1~20개)이고, `file`(있으면 `client/` 안의 `.js`)은 `function (moida, settings, api) { … }`의 몸통이다: 켜진 동안, 그리고 앱이 `moida.json`의 `modules`에 이 플러그인을 적었을 때(적지 않은 옛 앱은 모두) 웹이 `moida.js` 뒤에 그 플러그인의 공개 설정과 함께 붙인다(`_blog/moida-plugins.ts`, 생성 파일 `_plugins/clients.generated.ts`). `api(method, 경로, 본문)`는 `/api/p/<이 플러그인>/<경로>`를 부른다 (공통 앱 도메인이면 `x-moida-app`, 플러그인 API 0.17). 켜진 플러그인의 `provides`는 앱 코드 일의 지시문에 "쓸 수 있는 라이브러리"로 적힌다. 이름마다 웹 `_blog/moida-catalog.ts`에 설명 한 줄을 적는다 (테스트가 맞춰 본다, 스킬 `library.md`가 거기서 나온다). `map`은 파일 없이 `moida.map` · `<moida-map>` · `<moida-place-list>`를 적었다 (코드는 웹에 있다)
- `app`: 앱 모듈로서의 칸 (플러그인 API 0.17, 2026-11-28, docs/스토어.md 15.3). `settings`(앱이 `modules.<이름>`에 적는 설정 칸: `label` · `type` text · bool · select · `options` · `help`), `limits`(앱 하나의 하루 한도: 이름 → 수), `usage`(콘솔 앱 관리 › 모듈 탭이 부르는 `api`의 GET 경로, `:app`에 앱 id, 답은 `{ lines: [{ label, value }] }`). 모듈 이름은 플러그인 이름이다 (`email`의 `moida.mail`). 앱 도메인 · 공통 앱 도메인에서 온 요청이면 동작은 `work.appId`로 부른 앱을 안다. 앱 함수의 `moida.module(<플러그인>).<동작>`(2026-11-29, `api/fn/modules/:plugin/:action`)도 같은 동작을 방문자로 부르고 `work.appId`는 그 함수의 앱, `work.place`는 앱마다 `app-fn:<앱 id>`다 (목록 파일 `api`에 있는 `Operation.ANYONE` · `Operation.FUNCTION` 동작만: 관리 · 서버 자신의 동작은 닿지 않는다). `Operation.FUNCTION`(플러그인 API 0.19)은 앱 함수만 부르는 동작이라 REST · MCP로는 없는 경로다 (`email`의 `notify`). 사용량 답에 `switches: [{ key, label, on, help, path }]`를 더하면 모듈 탭이 관리자만 바꾸는 스위치로 그리고 누르면 `POST /api/p/<플러그인>/<path> { on }`를 부른다 (2026-11-29, 앱마다 관리자가 정할 값: `email`의 회원 알림 메일) `tab: { name, page }`(플러그인 API 0.23, 2026-12-01): 앱 관리에 탭 하나를 더한다. `page`는 `web/` 안의 `.tsx`(서버가 시작할 때 있는지 본다), 웹이 빌드할 때 `_plugins/appTabs.generated.ts`로 넣고 켜진 플러그인의 것만 보인다(`?tab=p-<플러그인>`). 화면은 패키지 화면처럼 `{ call, notify }`에 `appId` · `appName`을 더해 받는다 (`email`의 구독자 탭)
- `capabilities`: 승인을 거치는 능력 (플러그인 API 0.24, 2026-12-02 Moida 2 S1-c, docs/운영.md 8.1). 이름(`email.app.send`) → `effects`(바깥으로 나가는 효과만: send · publish · deploy · delete · outbound · grant) · `target`(결재의 대상 종류) · `id`(대상 id를 받는 입력 칸) · `version`(대상 버전을 받는 입력 칸, 없으면 1) · `description` · `input`(그 칸 · `request_id` · `note`의 글). 동작 중인 동안 MCP 도구(점을 밑줄로, `email_app_send`)가 생기고, 부르면 코어가 결재(대상 버전은 `version` 칸의 값, 없으면 1)를 올린다. 그 이름은 `request_approval`로 올리지 못한다. 승인 뒤 실행은 지금처럼 패키지가 `event:task.approval.granted`로 한다 (`email` · `code-github`의 `code.task.start` · `browser-tabs`의 `browser.integration.write` · `enable`)
- `uses`의 `source` (플러그인 API 0.25, 2026-12-02 Moida 2 찾기): 에이전트(작업 토큰)가 부른 동작이 `work.noteSource({ kind: 'query', query } | { kind: 'page', url, title })`로 그 일의 출처 장부(task.sources)에 남긴다. 답의 출처 검사가 "이 일에서 읽은 주소인가"를 이 장부로 본다 (`web-search`의 검색어, `browser-tabs`의 `browser_read_result`가 읽은 페이지). 주소의 등급은 `SourceTier`(plugin-api)
- 검색 구독 메일 (플러그인 API 0.27, 2026-12-04 Moida 3 S5): 메일 길(`provideMail`)의 `BaseMailer`에 `sendLetter(letter)`가 더해졌다: 코어 search가 구독 메일 한 통(받는 주소 · 제목 · 마크다운 · 해지 주소 · 원클릭 해지 주소)을 주고 `'sent' | 'blocked'`(사용량 한도)를 받는다. 해지 링크 · `List-Unsubscribe` 머리글은 플러그인이 붙인다 (`email`, docs/이메일.md)
- 프로젝트 저장소 (플러그인 API 0.35, 2026-12-07): `uses`의 `project:repo`면 `work.projectHere()`(작업 토큰의 일이 가리키는 프로젝트 · 이은 저장소, 아니면 null)와 쓰기 동작의 `work.linkProjectRepo(공간, 프로젝트, 저장소 id, replace)`(`linked` · `same` · `taken`: 다른 저장소가 있으면 replace일 때만 바꾼다)를 쓴다. 코어 표 `task.projects`에 쓰는 유일한 길이다 (`code-github`의 `repo_link` · `repo_create`, docs/코드작업.md 9h)
- `server`, `uses`: 서버 코드와 쓰는 확장 지점 (`event:<무늬>`, `job:<이름>`, `action:<이름>`, `login:<이름>`, `delegate:<대상 종류>`). 객체설계 12장

## 켜기·설정

설치 마법사와 관리 화면(설정 → 플러그인)에서 켜고, 쓰는 권한을 확인하고, 설정 칸을 채운다. 화면이 생기기 전에는 명령줄:

```
pnpm plugin                                   들어 있는 플러그인과 상태
pnpm plugin enable messenger-telegram                              켜기 (쓰는 권한을 보여주고 허락)
pnpm plugin set messenger-telegram siteUrl https://blog.example.com   값 넣기
echo -n "<토큰>" | pnpm plugin set messenger-telegram token           비밀값은 표준 입력으로
pnpm plugin messenger-telegram connect                             관리 동작
```

- 플러그인 코드는 환경 변수를 직접 읽지 않는다. 이 Moida의 웹 주소 · 공통 앱 도메인은 `moida.site()`(`SiteOrigins { web, apps, owns(주소) }`, 플러그인 API 0.20)로 묻는다 (`email`: 바깥 주소를 비우면 웹 주소, 다른 호스트면 경고)
- 플러그인이 스스로 닫은 대상(붙잡은 클릭 · 누르기 계획 · 파일 칸 …)을 가리키는 기다리는 결재는 같은 쓰기 동작에서 `work.withdrawApprovals(공간, 대상 종류, 대상 id)`로 거둔다 (플러그인 API 0.21, 2026-11-30: 남은 카드를 승인하면 "승인한 클릭이 아니에요"가 뜨던 것). 취소뿐이라 `uses` 항목이 없고, 거둔 수를 돌려주며 두 번 불러도 같다. 결재를 가진 task가 platform `PluginApprovals`에 등록한다. 0.31(2026-12-06 K3b-2)부터 `work.sendBackApprovals(공간, 대상 종류, id, 동작, 정한 이, 메모)`로 기다리는 결재를 고쳐 달라고 돌려보낸다 (작업이 메모와 함께 다시 돈다, code-github의 AI PR 검토)
- `.env`에는 플러그인 설정을 두지 않는다. 서버 키(`MOIDA_SECRET_KEY`, `pnpm secret:new`)만 둔다.
- 켜진 플러그인의 비밀이 아닌 설정은 대화에서도 바꾼다 (2026-11-15 D, `propose_setting { setting: plugin, target_name }` → 승인 → `PluginEdit`). 비밀 칸과 켜고 끄기는 화면 · 명령줄에서만. 승인 화면에서 플러그인 설정의 줄은 모두 굵게 보인다 (바깥으로 보내는 곳이 많다)
- 켜고 끄거나 설정을 바꾸면 재시작 없이 반영된다 (`platform.plugin.changed` 이벤트 → 에이전트가 다시 등록, 서버는 매번 DB에서 읽음).
- 웹은 들어 있는 플러그인 화면을 모두 넣어 두고, 켜진 것만 그린다.
- **새 플러그인 폴더를 넣었을 때만** 서버·에이전트·웹을 다시 시작한다 (들어 있는 플러그인 목록은 시작할 때 읽는다).
- 새 버전이 확장 지점을 더 쓰면, 다시 켜서 허락하기 전까지 그 플러그인은 동작하지 않는다.
- 목록 파일 `api`의 `GET` 경로에는 읽기 동작(`Read`)만 건다. 쓰기 동작(`Command`)을 걸면 그 플러그인은 켜지지 않는다 (GET 정리 G2, 2026-12-06: 링크 · 그림으로도 불리는 GET이 무언가를 바꾸지 않게)
- 켰는데 서버 코드를 불러오지 못하면(문법 오류 · `register`의 오류 · 겹친 로그인 방법 · GET에 건 쓰기 동작) 그 플러그인만 멈추고 서버는 계속 돈다. 목록(`GET /api/plugins`의 `active: false` · `problem`, 설정 › 플러그인의 "동작하지 못함", `pnpm plugin`의 "켜짐 (동작하지 못함)")에 이유가 보이고, 방문자 목록 · 콘솔 메뉴에서는 빠진다 (2026-11-20). 경로가 모두 404면 여기부터 본다. 2026-12-06부터 들어 있는 플러그인이 멈춘 것이면 경로가 404가 아니라 422로 까닭을 말한다(`plugin_off` 꺼짐 · `plugin_grant` 새 권한을 다시 허락해야 함 · `plugin_problem` 동작하지 못함). 새 판의 목록 파일에 `uses`가 더해지면 서버를 올린 뒤 다시 허락하기 전까지 그 플러그인은 멈춘다: 설정 › 플러그인의 "다시 허락"(끄고 켜지 않아도 된다). 고친 뒤에는 다시 켜거나 서버 · 에이전트를 다시 시작한다

## 지켜야 할 것

- 웹 화면은 `react`와 자기 폴더 안의 파일만, 서버 코드는 `node:*`와 `apps/server/src/plugin-api`만 import한다 (`pnpm check`가 막는다). 웹 화면의 테스트(`web/*.test.ts`)만 `node:*`를 더 쓴다: 웹으로 복사돼 웹 테스트(`apps/web`의 `node --test`)로 돌고, 타입만 지우고 돌므로 매개변수 속성(`constructor(private x)`) 같은 문법은 쓰지 않는다
- 외부 서비스 호출은 `BaseGateway`를 상속한 클래스 하나에 모은다. 테스트는 가짜 서버로 (예: 텔레그램은 테스트용 Bot API `apps/server/src/testing/telegram.api.test.ts`)
- 화면이 받는 값은 `settings`(공개 설정)와 `context`(자리마다 정해진 값, `post.after`는 글 id·주소·제목)뿐이다
- 설정이 비어 있으면 방문자에게는 아무것도 보이지 않게 한다 (`context.preview`일 때만 안내)
- 로그인 플러그인은 "누구인지"만 알려준다. 주인인지는 코어가 정하므로, 주인이 계정 화면에서 연결한 계정으로만 로그인된다 (확장 지점 `login:<이름>`은 플러그인 API 약속이라 남겨 둔다. 쓰던 `login-github`은 2026-11-28에 지웠다: 관리자 로그인은 메일 + 비밀번호)
- 기능 패키지(자기 표 · API · MCP 도구 · 콘솔 메뉴)는 아래 "기능 패키지"를 따른다

## 기능 패키지

코어를 고치지 않고 자기 표 · API · MCP 도구 · 콘솔 메뉴를 갖는 플러그인. 예: `browser-tabs` (기능 문서 [docs/브라우저.md](../docs/브라우저.md)). 구조와 코어가 하는 일은 객체설계 12장.

```
plugins/<이름>/
  moida-plugin.json     "schema", "api", "tools", "menu"(page · group · icon. 옆 칸 aside(0.29)는 콘솔 U4에 없앴다) + uses: table · api · tool:<이름> · menu · task:request · credential:<종류>(0.30)
                        (옛 설정을 코어의 자격으로 옮기면 "moved": { "<옛 키>": "credential:<종류>" }: 서버가 시작할 때 넘기고 지운다)
                        (러너가 몇 초마다 묻는 도구는 "polled": true: 성공한 부름은 서버 요청 로그에 남기지 않는다)
  migrations/           <시각>_<이름>.sql (dbmate). 자기 스키마만 만들고 바꾼다
  server/plugin.ts      register(moida)에서 moida.addOperation(new XxxRead())
  server/operations.ts  Read · Command (plugin-api)
  server/views.ts       toJSON (콘솔 camelCase, MCP snake_case)
  server/tables.ts · schema.ts   pnpm db:rows가 만든다. 고치지 않는다
  web/<화면>.tsx         콘솔 화면. props로 call(method, path, body) · notify(text). call은 패키지 경로, '/api/'로 시작하면 코어의 읽기(GET)만
```

- 표는 자기 스키마(`schema`)에만. 코어 표를 읽거나 쓰지 않고 외래키도 걸지 않는다 (`space_id`는 값으로). `Work`가 다른 스키마의 표를 막고, `pnpm check`가 `work.sql`의 스키마를 본다
- 동작의 `allow`: `Operation.OWNER`(주인만), `Operation.ANYONE`(방문자도), `Operation.FUNCTION`(앱 함수의 `moida.module`만, 0.19), 또는 `Actor.RUN` 같은 권한. 관리 일은 늘 `Operation.OWNER`. 입력이 바깥 사이트로 나가는 에이전트 도구는 `Actor.AGENT_OUT`(에이전트만, 기기는 안 된다. 2026-11-21부터 모든 에이전트가 비공개도 읽는 같은 에이전트라 에이전트면 모두 통과한다, `browser-tabs`의 `site_run`)
- 입력은 `this.fields(raw, (f) => …)`로 읽는다 (틀린 칸을 모아 400). 뜻의 검사는 `run`에서 `RuleViolation`
- 목록 파일의 `api` · `tools`가 가리키지 않는 동작은 등록되지 않는다. 도구 입력 모양(`tools.<이름>.input`)을 바꾸면 쓰는 스킬 · 러너도 함께 고친다 (`browser-tabs`의 러너 쪽은 `apps/runner/src/tab-reader.ts` · `browser-doorbell.ts` · `browse-stage.ts` · `browse-login.ts` · `click-runner.ts` · `stop-hold.ts` · `press-loop.ts` · `press-calls.ts` · `login-runner.ts` · `login-calls.ts` · `moida-server.ts` · 사이트 도구의 `site-tool-calls.ts` · `site-build.ts` · `integration-runner.ts`, 스킬 `moida-browse`, 지시문 틀 `site-build`)
- 관리자의 대화에 말을 넣으려면 `uses`에 `chat`을 적고 쓰기 동작에서 `work.sendChat(공간, 대화 id 또는 null, requestId, 글)` (플러그인 API 0.10): 콘솔에서 보낸 말과 같다 (덧붙인 말 · 새 대화 · 같은 requestId는 한 번). 누가 보낸 말인지(관리자가 이어 둔 계정인지)는 패키지가 확인한다. 대화의 답은 `task.chat.said`(최종 답 · 덧붙인 말의 답 · 실패)로 받는다 (`messenger-telegram`)
- 러너가 부르는 도구를 그 러너가 쥔 일에 묶으려면 `work.leased(id)` (플러그인 API 0.3): 코어가 임대를 확인하고 일의 id · 종류 · 입력(`LeasedWork`)을 준다. 0.4부터 일의 대상(`targetKind` · `targetId` · `targetVersion`), 0.5부터 지시(`instruction`), 0.7부터 관리자가 쓴 지시(`ownerText`: 위임된 일이면 맨 위 일의 제목과 지시, `read_url`의 기준과 같은 글)도 준다. 쥐고 있지 않으면 거절한다 (`code-github`의 `code_credential` · `code_pull_opened`, `browser-tabs`의 `browser_job` · `browser_click_hold` …)
- 에이전트의 위임을 대상 종류로 먼저 보려면 `moida.guardDelegate('<대상 종류>', new XxxGuard())` (플러그인 API 0.9, 읽기 동작 `Read`, 맡기는 에이전트의 자격): `RuleViolation`을 던지면 그 글로 위임이 거절된다 (`browser-tabs`의 `GuardSiteDelegation`: 켜진 사이트 도구가 있는 사이트의 browse는 도구를 써 본 뒤에만)
- 반복 작업이 바깥에 보내고 결과를 적으려면 `run(own)`의 `own('동작', 입력)`으로 자기 동작(`Operation.SYSTEM`, `api`에 없어도 된다)을 부른다 (플러그인 API 0.13, `email`의 `deliver`: 잡기 → SMTP → 적기). 공개 앱의 이름 · 주소 → id · 바깥 주소는 `work.lookup('app' | 'app-id' | 'app-url', …)` (`uses`의 `lookup:<종류>`). 소식 메일에 동의한 계정의 메일은 `work.lookup('news-address', [계정 id])`, 알림 메일 받기를 켠 회원의 메일은 `work.lookup('member-address', [회원 id])`(0.19), 앱 소식 받기를 켠 회원의 메일은 `work.lookup('member-news-address', [회원 id])`(0.22): 둘 다 서버 자신의 동작(이벤트 · 반복 작업)에서만 된다 (플러그인 API 0.15, `email`). 회원 닉네임은 `work.lookup('member-name', [회원 id])`(0.23): 관리자의 동작과 서버 자신에서만 된다 (`email`의 구독자 탭). 이벤트 처리기(`BaseHandler`) · 확인 메일(`BaseMailer`) · 관리 동작도 `register`에서 받은 `moida.own()`으로 같은 길을 쓴다 (플러그인 API 0.16, `email`의 `MailGate`: 보내기 전에 사용량을 세고 한도를 본다)
- 이벤트를 받아 표에 쓰거나 이벤트를 남기려면 `moida.onEvent(무늬, new XxxCommand())`: `allow = Operation.SYSTEM`, 코어가 트랜잭션 하나에서 돌린다 (처리기 `BaseHandler`는 DB에 쓸 길이 없다)
- 이벤트는 `plugin.<스키마>.<무엇>` 이름으로만 남긴다. 에이전트에게 일을 맡기려면 `uses`에 `task:request`를 적고 `task.task.requested`를 남긴다 (그 밖의 코어 이벤트는 `work.record`가 막는다)
- 마이그레이션은 배포 때 코어와 함께 적용된다 (`docker compose`의 migrate가 `plugins/*/migrations`도 읽는다. 테스트 DB와 `pnpm db:rollback`도 같다). 마이그레이션 뒤 `pnpm db:rows`
- 콘솔 화면은 react와 자기 `web/` 폴더만 가져온다 (웹으로 복사되므로 `server/`를 가져오지 않는다). 서버가 내보내는 모양은 화면 안에 타입으로 적는다
