# blog 모듈

## 하는 일
방문자가 읽는 스토어의 앱(모두 정적 앱, 무엇을 받는지는 선언서로)과 그 글 엔진. 앱, 글(판·발행), 메뉴, 매거진 호, 사진, 페이지, 소재(글을 쓰기 위한 작업대).

- `app/`: 스토어의 앱 (`App`, 스토어 1단계, [docs/스토어.md](../../../../../docs/스토어.md) 8장). 종류(칸은 남기지만 읽지 않는다, 2026-11-28: 새 앱은 보내지 않으면 기본값 `App.PLAIN`, 만들 때 준 blog · magazine은 시작 메뉴의 기본만 정한다. 무엇을 받는지는 선언서로) · 주소(`/<slug>`, `App.checkSlug` · 못 쓰는 이름 `App.RESERVED`) · 공개 여부(비공개로 만들고 관리자만 공개) · 순서 · 설명 · 아이콘.
  `api/apps`(목록 · `by-slug/:slug` · `by-slug/:slug/icon`은 누구나 — 방문자는 공개 앱만(방문자의 앱에도 `id`, S5b: 웹이 앱 표 읽기 · RSS를 묻는다), 만들기 · 고치기 · 지우기 · 아이콘은 관리자). 만들기 · 고치기는 `AppEdit` 한 줄을 지난다(관리자 REST · 설정 바꾸기 제안의 미리 해 보기 · 승인 뒤 적용): 만들기는 시작 메뉴(블로그: 글, 매거진: 호, 이름을 주면 그 글 목록 메뉴들)를 준비하고 `save`가 앱 → 메뉴 순서로 저장한다. 대화의 `propose_setting app`은 공개 여부를 받지 않는다 (페이지와 같다: AI · 기기가 공개하는 길은 없다).
  지우기는 글 · 호가 없을 때만(409, 낡은 version이 아니라 `Conflict` 그대로라 화면이 까닭을 보인다), 빈 메뉴는 함께 지우고 앱에 든 페이지는 앱 밖으로 푼다 (AI가 만든 결과물이라 `/pages/<이름>`으로 남는다, 2026-11-28). 휴지통의 글은 막지 않는다 (2026-11-23): 옮길 수 없는 글이라 `AppService.remove` · `MenuService.remove`가 먼저 그 자리에서 뺀다 (`PostRepository.lockTrashedIn` → `Post.unplaceTrashed`: 메뉴 · 호에서 빠지고, 앱을 지울 때는 앱에서도 빠져 임시 글. 휴지통에는 그대로). 호를 지울 때의 빼기(`Post.joinIssue(null)`)도 휴지통 글에 된다. 그래서 두 Service는 글의 Repository를 함께 쓴다 (`IssueService`와 같은 예외). 회원이 남은 앱도 지우지 않는다 (2026-11-23, 409 "앱에 회원 N명이 남아 있어…"). 앱 데이터의 줄이 남은 앱은 `withData`(`RemoveAppInput`, 화면이 내보내기 zip을 받은 뒤 보낸다)일 때만 지운다 (2026-11-27, 아니면 409 "…내보낸 뒤 데이터와 함께 삭제해 주세요"): 트랜잭션 전에 community에 Lookups `app-members` · `app-rows`로 묻고, 회원 글 앱의 422가 먼저 나도록 `App.remove` 뒤에 던진다. 지운 앱의 표 · 앱 스키마는 community가 `blog.app.changed`(deleted)를 받아 지운다. 공개 여부가 바뀌거나 지우면 `blog.app.changed`(vault의 그래프 사본, 1-2단계)
  앱별 운영 (스토어 2단계, [docs/스토어.md](../../../../../docs/스토어.md) 10장): 편집 방침(`apps.policy`, 메뉴는 `menus.policy`). 앱 운영 팀(`apps.agent_id` · `menus.agent_id` · `new_team` · `AppTeam`)은 2026-11-21에 없앴다: 모든 에이전트가 같은 에이전트라 어느 앱 · 메뉴에나 초안을 놓는다 (`blog_menus`의 `can_write`는 늘 true, MCP는 칸을 더하기만 한다). 대화의 `propose_setting app`은 `policy`를 받는다 (운영 팀 칸은 모르는 칸이라 400)
  방문자 첫 화면 고정(`apps.home`, 공개 앱만 · 공간마다 하나): `PUT api/apps/home`(관리자만, 공간의 앱을 모두 잠그고 푸는 것부터 저장), 비공개로 바꾸면 `App.edit`이 푼다. 대화로는 바꾸지 않는다
  앱마다 도메인 (스토어 3-0, [docs/스토어.md](../../../../../docs/스토어.md) 11.4): `apps.domain`(모든 공간에서 하나) · `domain_checked_at`. 규칙은 `App.checkDomain`(도메인만 · IP · localhost · 사이트 주소의 도메인 422), 겹침은 `AppEdit.update`가 미리(409) · DB UNIQUE가 끝에. 관리자의 `PATCH`만 바꾸고(기본 도메인은 트랜잭션 전에 platform `HostGate.siteHost`), 대화의 제안은 `AppEdit.apply`가 막는다. 바꾸면 확인을 비운다.
  연결 확인: 앱 도메인의 `GET /.well-known/moida-domain`(`AppDomainController`, `AppQuery.domainProof`)이 `AppDomainProof`(서버 키 `app-domain` HMAC, "앱 id:도메인")를 내고, 관리자의 브라우저가 그 값을 `POST api/apps/:id/domain/check`로 보내면 `App.confirmDomain`. 읽어도 되는 출처(CORS)는 요청의 `Origin`이 사이트 주소일 때만 싣는다 (2026-11-25: GET 한 번으로 콘솔이 있는 사이트를 드러내지 않게). 서버는 밖으로 요청하지 않는다. `GET api/apps/domains`(누구나): 공개 앱의 확인한 도메인 → 웹이 Host로 앱을 고른다.
  `BlogModule`이 platform `HostGate`에 앱 도메인 목록(`AppQuery.hosts`: 도메인 → 앱 id, 확인 전 것까지, `registerApps`)과 앱 도메인에서 열 경로(사진 · 앱 아이콘 · 연결 확인 값의 GET, `openPaths`)를 등록한다. 도메인을 바꾸거나 앱을 지우면 `HostGate.stale`. 보관 형식에는 넣지 않는다 (배포마다의 값)
  회원 글 앱 (스토어 3-1 → 2026-11-28 선언서로): 보이는 코드의 선언서에 `"community": true`(`"members": true`와 함께, `AppManifest`)인 앱이 회원 글 · 댓글 · 신고를 받는다. 앱 종류로 나누지 않아 메뉴 · 블로그 글도 함께 둔다. 회원 · 글 · 댓글은 community 모듈에 있고, 이 앱은 지우지 않는다(`App.remove` 422, 비공개로 둔다). community가 공개된 회원 글 앱인지 Lookups `community-app`으로 묻는다 (`AppQuery.names`의 `code_manifest->>'community'`). 스토어의 "회원 글 · 댓글 받기"는 앱을 만든 뒤 이름 있는 시작 화면 `community`(시작 코드 + members · community 선언서)를 첫 코드로 둔다. 옛 커뮤니티 종류 앱은 서버가 시작할 때 `AppCodeConvertService.markCommunities`가 보이는 버전(없으면 시작 코드) 위에 그 선언서의 버전을 쌓아 바로 보인다 (`AppCode.COMMUNITY_NOTE`, 종류 칸을 읽는 곳은 이 전환 하나).
  공개는 연결을 확인한 도메인이 있어야 한다(`App.edit`, 공개로 바꿀 때만 422: 회원 가입 · 쓰기가 앱 도메인에서만 되어서), 공개 중에는 확인한 도메인을 바꾸지 않는다(`App.setDomain` 422, 비공개로 바꾼 뒤에. 도메인은 백업에 없어 복원한 공개 커뮤니티는 그대로 정하고 확인한다). 화면은 다른 앱처럼 정적 앱이다 (2026-11-28): `t/<글 id>`는 데이터의 screen이 topic(`AppScreenQuery.TOPIC`, 어느 앱이든)이고, 글 · 댓글 · 회원은 앱 JS가 `moida.js`로 읽는다

- `app-code/`: 앱 코드 (스토어 1-6, [docs/스토어.md](../../../../../docs/스토어.md) 9장). 앱마다 자기 코드 묶음(HTML · CSS · JS · 그림)을 버전으로 쌓는다(`AppCode`: `apps`의 코드 칸 + 추가만 하는 `app_code_versions`). 묶음 규칙은 `AppCodeBundle`(파일 규칙은 `PageFiles` 그대로 + 크기 · `moida.json`의 바깥 주소), 앱은 모두 정적 앱이다 (2026-11-28 템플릿 앱 없앰, 스토어 14.3): `render`는 없거나 static, template은 422. 코드가 없는 앱은 시작 코드 하나(`AppStarterGateway`: 저장소 `apps/server/starters/app`, `AppCodeFiles.starter`)로 보인다. 이름 있는 시작 화면(`AppStarterGateway.NAMED`: `intro` Moida 소개 페이지(2026-11-26) · `community` · `blog`(Moida 2 S5b: 글 표 `posts`(공개 · 기록 · RSS)를 선언하고 `moida.from('posts')`로 목록 · 글을 그리는 앱, 블로그 → 앱))은 "시작 코드로"에 `template`을 주면 그 화면이 새 버전이 된다 (`StarterCodeInput`, 모르는 이름은 422).
  템플릿 앱 전환 (`AppCodeConvertService`, 서버가 시작할 때 `BlogModule.onApplicationBootstrap`): 보이는 버전이 템플릿(앱 줄 `code_manifest.render`가 static이 아니고 `AppCodeQuery.templatedOf`)이면 시작 코드 + 앞 버전의 HTML 아닌 파일 + 앞 선언서(`AppManifest.legacy`)로 버전을 쌓아 바로 보인다(`AppCode.convert`, 메모 `AppCode.CONVERTED_NOTE`). 전환 버전보다 앞의 템플릿 버전은 다시 공개하지 않는다 (`AppCodeService.manifestAt` 422). 옛 백업의 템플릿 코드는 `RestoredAppCode`가 그대로 넣고 앱 줄에 `render: template`을 남긴다. 복원이 커밋되면 `AppCodeConvertService.afterRestore`(platform `ArchiveQuery.registerAfterRestore`)가 바로 전환한다 (2026-11-29).
  공개 앱의 새 버전은 확인 대기(`code_pending_seq`, `blog.app_code.added`의 `pending` → 즉시 알림), 관리자가 `show`로 공개하면 풀린다(`blog.app_code.shown`의 `settled`). 비공개 앱의 새 버전은 바로 보인다.
  대화의 make 일이 만든 확인 대기 버전은 task가 결과 카드에 공개 승인(`blog.app_code.show`, 대상 앱 · 판 = 버전)으로 싣고, 승인하면 능력 `AppCodeShowCapability`(도구 없음, task의 `CapabilityApprovedHandler`가 부름) → `AppCodeService.showApproved`(그 동작의 `ApprovedActor`만) → `AppCode.showApproved`: 아직 보이지 않을 때만 보인다 (더 새 버전이 보이면 되돌리지 않는다, 스토어 1-6b).
  대화로 배포 (2026-11-24, 스토어 13장): task가 관리자의 대화 요청을 확인하고 바로 승인한 결재 `blog.app.publish`(`App.PUBLISH_ACTION`, payload `scope`)를 능력 `AppPublishCapability`(도구 없음)가 받아 `AppService.publishApproved` → `App.publishAsked`(ship이면 비공개 → 공개, 관리자의 공개와 같은 `edit` 규칙, 바꾸면 `HostGate.stale`). 빠진 점(없는 앱 · 도메인 확인 전 커뮤니티)은 platform `ActionChecks`에 `AppQuery.publishProblem`으로 등록한다
  관리자 `api/apps/:id/code`(코드 · 바뀐 점 · zip 받기 · zip 올리기 · 공개 · 시작 코드로 · 미리 보기 주소). AI는 만들기 작업의 `payload.appCode`로만 버전을 만든다: `task.app_code.built` → `AppCodeBuiltHandler` → `AppCodeService.built`(가장 새 버전 · 시작 코드 위에 얹기, 실행마다 버전 하나, 규칙에 맞지 않으면 `blog.app_code.refused` → 알림). MCP `app_code_base`(run, 쥔 일만): 고칠 앱의 지금 코드. 앱 화면 공개를 검수하는 일(task의 `payload.inspect`, 2026-11-20)도 그 앱의 같은 코드를 받는다 (러너가 작업 폴더의 app/에 둔다).
  방문자 화면은 `api/apps/site/:slug/screen`(`AppSiteQuery`: 앱 · 토큰 · 버전을 정하고 주소가 가리키는 묶음의 파일을 답한다, `AppScreenQuery`: 그 주소의 방문자 데이터, 앱 종류로 나누지 않는다) · `files/*path`. `AppScreenStaticView`: 폴더가 든 이름 `PageFiles.of(raw, true)`, 확장자 없는 없는 주소는 `index.html` (스토어 9.13). AI 작업의 결과물에 `app.zip`이 있으면 그 안이 묶음 전체다(`AppCodeService.BUILD_ZIP`, AI가 내용을 받지 못한 파일 `AppCodeQuery.givenOf`의 밖은 남긴다). 웹이 넘긴 `host`가 그 앱의 도메인이면 도메인의 뿌리가 앱 주소이고 기본 도메인에 있는 것은 사이트 주소로 적는다(`AppScreenDataView`의 `site`), 다른 호스트인데 확인한 도메인이 있으면 그 도메인으로 보낸다(`permanent`, 스토어 3-0). 볼 수 있는 앱 = 공개 앱, 또는 미리 보기 토큰(`AppTicket`, 30분, 앱 하나 · 버전 하나)의 그 앱. 한 칸짜리 다른 주소는 데이터의 screen이 `view`(`AppScreenQuery.VIEW`, 어느 앱이든)다. 옛 페이지 앱의 "공개 페이지가 화면"(스토어 9.11.4)은 2026-11-28에 없앴다: 화면은 늘 앱 코드다. 데이터 블록 · `<base>` · 화면의 격리 머리글은 웹이 붙이고 그리기는 앱 JS가 한다. 앱 코드는 서버에서 실행되지 않는다
  앱 플랫폼 (스토어 12장, 2026-11-22): 선언서 `moida.json`은 `AppManifest`가 읽는다 (그리는 법 · 바깥 주소 · 회원 `members` · 브라우저 권한 `permissions` · 고정 화면의 테마 `theme` · 표 `tables`). 버전을 쌓을 때 모양을 검사하고(`assertFits`: 회원 규칙의 표는 선언서에 members가 있을 때만 (앱 종류로 풀지 않는다), `assertExtends`: 칸의 타입은 바꾸지 못한다), 보이는 버전의 선언서는 정리한 모양으로 `apps.code_manifest`에 둔다 (`AppCode.add` · `show`가 함께 바꾼다). `blog.app_code.shown`에 `members` · `tables`를 실어 community가 표를 맞춘다. 앱 함수(2026-11-28, docs/앱함수.md, 원칙 11): 선언서의 `functions` · `outbound` · `secrets`는 `AppFunctionsSpec`이 모양을 보고, 묶음에 붙일 때(`AppManifest.withCode`) 함수 파일(`functions/<이름>.ts` → `.js`)이 있는지 보고 `functions/` 아래 파일의 해시를 모아 `blog.app_code.shown`에 `functions` · `outbound` · `secrets` · `code`로 싣는다. `functions/` 아래 파일은 방문자에게 내보내지 않는다 (`AppCodeBundle.isPrivate`, `design.md`와 같다). 코드는 blog에서 돌지 않는다
  화면의 `open`(`AppScreenAccess`): 그 앱의 확인한 도메인으로 왔고 미리 보기 토큰이 없을 때만 참. 웹이 그때만 격리를 푼다 (스토어 12.2). Lookups `member-app`(`code_manifest.members`인 공개 앱) · `app`을 community에 준다.
  배포 (스토어 12.5): MCP `app_code_upload`(write, `AppCodeQuery.deployTicket`)가 올리기 표(`DeployTicket`: 앱 · 그때의 마지막 버전 · 크기 · sha256 · 메모, 10분)를 주고, `PUT api/apps/:id/code/versions`(머리글 `X-Moida-Deploy`, 로그인 없음, `AppCodeService.deployed`)가 그 표로 zip을 받아 새 버전을 쌓는다. 요청자는 표다: 표와 다른 묶음 · 다른 앱은 403, 그사이 버전이 생겼으면 409. 공개 앱은 확인 대기.
- `post/`: 글(`Post` + 판 `PostRevision`), 내용(`PostContent`: 제목·본문 md, 앞부분·찾기용 글자), 주소 규칙(`SlugPolicy`).
  `api/posts`: 목록(방문자는 공개 글만, 주인은 공개 범위별 + 탭별 글 수), 주소로 열기(`by-slug/:slug`, 방문자는 공개·링크만),
  편집기용 읽기, 새 글(`requestId`로 한 번만), 고쳐 쓰기(새 판, `version`), 공개 범위(`/status`), 휴지통(`DELETE`)·되살리기(`/restore`).
  글은 wiki와 잇지 않는다 (2026-12-01, 원칙 4: wiki는 참고 자료로 읽을 뿐). 블로그도 앱 중 하나라 에이전트는 MCP `blog_posts`(`PostQuery.forTool`, write: 기본 임시 글만 · 앱 · 메뉴 · 고친 때로 좁혀 `post_id` · `version`)로 글을 골라 발행 승인을 올린다 (앱 데이터의 `app_rows` → `app.row.publish`와 같은 모양).
  MCP 도구 `blog_get_post`(휴지통 글은 없는 글과 같다. 작업 토큰에 봉인된 읽기 허락(`Actor.mayRead`, 대화의 참조 2026-11-15 B · 검수할 글 2026-11-20)이 있는 글은 쓰기 권한 없이도 그 작업에서 읽힌다. 도구가 `hasReadGrants`면 열린다)와 `blog_save_draft`(`PostService.saveDraft`, 주소·정렬은 건드리지 않고, 고칠 때는 `base_version`이 꼭 있어야 한다).
  결재한 공개는 능력 `blog.post.publish`(`PostPublishCapability`, Moida 2 S1: platform `CapabilityRegistry`에 등록, MCP `blog_post_publish { request_id, post_id, note? }`, 대상 버전은 `PostQuery.publishVersion`) → 승인되면 task의 `CapabilityApprovedHandler` → `runApproved` → `PostService.publishApproved` → `Post.publishApproved`.
  글은 공개 · 비공개뿐 (2026-12-01, 화면 · 도구 · 지시문의 "초안"은 "비공개 글", 저장 값 draft는 그대로): 대화마다 글 하나 — `saveDraft`가 새 글이면 트랜잭션 전에 platform Lookups `chat-tasks`(task, 그 작업이 든 대화의 일들)로 묻고, 그 일들이 그 앱 · 메뉴의 앱에 만든 비공개 글(`PostRepository.openInTasks`, `made_by_task`)이 있으면 409(같은 request_id의 재전송은 `Idempotency`가 먼저라 막지 않는다). 앱 관리 › 글의 한꺼번에 `POST api/posts/bulk`(`PostService.bulk`, 관리자만: publish는 글마다 따로 · 막힌 글은 까닭과 함께, trash는 `trashMany`).
  보관 파일은 `PostArchiveQuery`: 앱 `blog/apps/<주소>.yml`(앱 하나에 파일 하나, 스토어 1-3)과 보이는 버전의 코드 `blog/apps/<주소>/code/<파일>`(이름 순서, 스토어 1-6c), 글과, 남은 글이 쓰는 사진 · 앱 아이콘 `assets/<해시>.<확장자>`(휴지통 글에만 붙은 사진은 뺀다. 디스크에 없는 파일은 로그만 남기고 뺀다). 글마다 붙은 사진은 앞부분 `moida_assets`에, 든 앱은 `moida_app`에, 올린 메뉴 · 호는 `moida_menu` · `moida_issue`에 적는다. 메뉴 · 호(`MenuArchiveQuery`: `blog/apps/<주소>/menus.yml` · `issues/<메뉴>/<번호>.yml`)와 AI가 만든 페이지(`PageArchiveQuery`: `blog/pages/<이름>.yml` + 보이는 판의 파일)도 함께 (2026-11-28). 공개 저장소로는 공개 앱과, 공개 앱에 든 공개 글 · 그 사진 · 공개 앱의 아이콘 · 메뉴 · 발행한 호, 공개 페이지(앱 밖이거나 공개 앱)만 나간다.
  복원의 blog 몫은 `PostRestore`(`RestoredApp` · `RestoredPost` · 메뉴 · 호 · 페이지의 `RestoredPlaces`(`RestoredMenu` · `RestoredIssue` · `RestoredPage`: 만들 때와 같은 규칙 `Menu.open` · `Issue.open` · `PageFiles`, 페이지는 판 1), 새 행만 넣는 `PostRestoreRepository`): 앱은 id · 종류 · 공개 여부 · 아이콘 그대로(칸은 `App.checked` · `App.checkSlug`, 버전은 1부터), 글이 없는 앱을 가리키거나 공개 · 링크 공개 글이 앱 밖이면 멈춘다. 사진은 이름의 해시와 파일의 앞부분을 확인하고, `moida_assets`가 없는 옛 백업은 본문의 `/api/files/<해시>`로 사진 행을 만든다. 앱 코드는 `RestoredAppCode`(묶음 규칙 `AppCodeBundle`)가 읽어 그 앱의 버전 1(`restore`, `code_seq` 1)로 넣는다. 앱 파일이 없는데 공개 · 링크 공개 글이 있으면 앱이 생기기 전의 백업이라 모든 글을 기본 앱(`RestoredApp.former`: 블로그, `/blog`, 공개, id = 공간 id. vault도 같은 규칙)에 넣는다
- `asset/`: 사진(`Asset`, 글 ↔ 파일 한 행), 형식 판단(`ImagePolicy`: 파일의 앞부분으로, PNG · JPEG · WebP · GIF만).
  `POST api/posts/:id/assets`(주인만, 본문이 파일 그대로), `GET api/files/:hash?ticket=`(공개 앱의 공개 · 링크 공개 글의 사진은 누구나, 앱 코드 미리 보기 토큰(`AppTicket`)이 있으면 그 앱의 공개 · 링크 공개 글의 사진도, 스토어 1-6b). 파일은 platform의 `BlobStore`에 있다
- `basket/`: 소재(`BasketItem`, 공간마다 기본 상자 하나를 처음 담을 때 만든다). `api/basket/items`(주인만), MCP 도구 `basket_get`(write 권한).
  브라우저 확장의 "이 페이지 보관"은 MCP `keep_page`(upload 기기, 2차 4단계, `BasketService.keep`): 링크 소재 하나(`actor_type` device), 읽은 글은 비밀값을 지워 메모로, 같은 주소는 한 번(`duplicate`).
  지금은 세션·글·링크·메모만 담는다. 사진·파일은 소재용 올리는 길이 없어 받지 않는다
- `page/`: 페이지(`Page` + 판, 파일 목록 `PageFiles`, 보기 표 `PageTicket`). AI가 만든 HTML 묶음을 바깥 주소(`/pages/<이름>/`)로 내보낸다.
  만들기 작업이 끝나면 `PageBuiltHandler`(`task.page.built`) → `PageService.built`: 페이지가 없으면 만들고(이름은 `Page.nameOf(title)`, 겹치면 번호) 판을 붙여 그 판을 보이게 한다.
  `api/pages`: 목록(주인은 전부 + `lastTaskId`, 그 밖은 공개 페이지의 이름 · 제목만), 상세와 판 목록 · 제목 · 공개 범위(`PATCH`) · 보이는 판 옮기기(`/current`)는 주인만.
  바깥 주소는 `GET api/pages/site/*path`(웹이 `/pages/…`를 넘긴다, `PageQuery.site` → `PageSiteAnswer`). 시험은 task와 이어져 `src/testing/page.api.test.ts`에 있다
  자라는 페이지 (2차 5단계): 방향(`pages.direction`, 관리자만 `edit`), 있는 페이지의 새 판은 앞 판 위에 이번 파일을 얹는다(`PageFiles.overlay`, 고칠 페이지가 없는데 문이 없으면 만들지 않는다). 공개 페이지의 새 판은 확인 대기(`pending_seq`, 이벤트 `blog.page.pending` → `BlogNotices` 즉시 알림)이고 `switchTo`로 그 판(이상)을 보이면 풀린다(`blog.page.shown` → 알림 읽음). 대기 판은 판 번호를 봉인한 보기 표(`PageTicket(pageId, seq)`)로 미리 본다.
  바뀐 점 `GET api/pages/:id/revisions/:seq/changes`(`PageDataDiff`: 앞 판과 `data.json`의 잎을 비교, 주인만). MCP `page_base`(run, `page.tool.ts`): 페이지를 고치는 만들기 일을 쥔 러너만(platform `Leases`) 가장 새 판의 글 파일 · 방향을 받는다

- `menu/`: 블로그 메뉴(`Menu`, 2차 6단계, 쓰지 않던 categories를 넓힘). 앱 하나에 든다(스토어 1단계, 만들 때만, 어느 앱에나 둔다) · 종류(posts · issues · pages · page, 만들 때만) · 주소(`/<앱>/m/<주소>`, 앱 안에서 하나) · 순서 · 편집 방침 · RSS. `api/menus?app=`(목록은 누구나 — 방문자는 공개 앱의 이름 · 주소 · 종류 · 앱 주소만, 쓰기는 관리자), MCP `blog_menus`(write: 앱 · 메뉴 · 편집 방침 · 만드는 중인 호 · `can_write`, `app_id`로 한 앱만. 한 앱이면 그 앱의 최근 공개 글 10개 `recent_posts`: 문체 프로필을 만드는 에이전트가 읽는다, 2026-11-20 피드백에서 배우기).
  무엇을 담는지는 `Menu.assertHolds`. `blog_save_draft`의 `app_id`와 `menu_id`가 다른 앱이면 `Menu.assertInApp`이 422. 담긴 것이 있으면 지우지 않는다.
  올리기: 글은 `POST api/posts/:id/menu`(관리자) · `blog_save_draft`의 `menu_id`(`Post.placeIn`), 페이지는 `PATCH api/pages/:id`의 `menuId`(`Page.placeIn`, 페이지 하나 메뉴는 메뉴를 잠가 하나만). 올린 것은 공개 대기이고 공개는 공개 범위로. 글 · 페이지 목록의 `?menu=`, 보관함 줄의 `place`. 결과 카드 전에 메뉴에 올리지 않은 글의 발행을 짚는다(platform `ActionChecks`, `PostQuery.publishProblem`)
- `issue/`: 매거진 호(`Issue`, 쓰지 않던 series를 넓힘). 호 목록 메뉴 안의 번호(메뉴를 잠가 다음 수), 글은 `posts.issue_id` · `issue_order`로(`Post.joinIssue`, 메뉴에서는 빠진다). `api/issues`(발행한 호 · `by-number/:menu/:number`는 누구나, 쓰기 · 발행은 관리자), `blog_save_draft`의 `issue_id`.
  발행은 호 전체를 한 번에: 관리자의 `publish`(못 하면 422)와 결재 동작 `blog.issue.publish`(능력 `IssuePublishCapability`, MCP `blog_issue_publish`, 대상 버전 `IssueQuery.publishVersion` → `IssueService.publishApproved`, 결과 `blog.issue.published` · `publish_failed`, 같은 결재는 `Idempotency`로 앞 결과를 다시). 휴지통 글 · 빈 호 · 결재 뒤 바뀐 호면 아무것도 바꾸지 않는다. 결재한 공개의 요청자 · 결과는 글과 같은 `PostPublish` 정책

엔티티는 `TableEntity`(platform)로 표 한 줄을 들고, Repository(`TableRepository`)는 바뀐 칸만 저장한다 (객체설계 6장). 칼럼을 아는 곳은 `blog.tables.ts`, Entity의 `RULES`, Input의 `COLUMNS`, View의 `toJSON`, 보관·복원이다.
글의 주소·태그·정렬은 `Post.RULES`를 지나 `edit(content, changes)`로 바뀌고(주소의 모양과 겹침은 `SlugPolicy`가 먼저 본다), 공개 범위·휴지통은 동사 메서드로만 바뀐다.
`Post`는 지금 판·판 수를 함께 읽어(`LoadedPost`) 판을 `saveParts`로 저장하고, 같은 값은 적지 않아 바뀐 것이 없으면 버전도 그대로다. `Asset`은 id가 없어 `BaseEntity`다.
글의 View는 보는 사람마다 둘이다: 비공개까지 보는 요청자는 `PostView` · `PostPageView`, 아니면 `Public…`. 쓰기 결과는 `SavedPostView` 하나. 읽기는 `PostQuery`가, 쓰기 결과는 `Post.view(actor)`가 고른다.

## 소유 데이터
스키마 `blog`: apps, app_code_versions(추가만), menus, issues, posts, post_revisions, assets, pages, page_revisions(추가만)
스키마 `work`: baskets, basket_items

## 데이터 묶음
- 앱: apps (스토어 1단계. 앱과 시작 메뉴를 한 번에 바꾸는 `AppEdit`, 지울 때 안의 페이지를 앱 밖으로 푸는 `AppService`만 메뉴 · 페이지의 Repository를 함께 쓴다, `IssueService`와 같은 예외)
- 글: posts + post_revisions
- 사진: assets
- 페이지: pages + page_revisions (파일은 platform.blobs를 값으로)
- 앱 코드: apps의 코드 칸(code_seq · code_pending_seq · code_versions) + app_code_versions (스토어 1-6. 앱 설정과 같은 줄이라 `AppCode`와 `App`이 같은 `version`을 쓴다. 버전의 `app_id`는 외래키 없는 값)
- 메뉴: menus (2차 6단계)
- 매거진 호: issues (+ 든 글의 posts.issue_id · issue_order. 호와 글을 한 번에 바꾸는 `IssueService`만 글의 Repository를 함께 쓴다, 객체설계 4장 예외)
- 소재: baskets + basket_items

## 공개 API (`index.ts`)
`BlogModule`, `BlogTools`(블로그 도구 목록, mcp 모듈이 모아서 연다)

## 내보내는 이벤트 / 받는 이벤트
칸의 원본은 `blog.events.json` (리팩토링 R3c): 여기는 뜻을 적고, 칸이 바뀌면 그 파일을 고친다. 목록에 없는 주제 · 칸은 내보낼 때 막힌다.

`blog.post.published` · `blog.post.updated` · `blog.post.unpublished` · `blog.post.deleted` (v1: postId, slug, title, status, appId, postVersion. 메일 플러그인 · task가 받는다. vault는 받지 않는다, 2026-12-01). `published`에는 글의 앞부분 `excerpt`(md 문법을 걷은 160자)도 실린다: 플러그인 email의 새 글 소식 메일이 요약으로 쓴다 (2026-11-29). 임시 글은 알리지 않는다. 공개 글이 다른 앱으로 가면 `updated`.
`blog.app.changed` (v1: appId, visibility, appVersion, deleted. 앱의 공개 여부가 바뀌거나 앱을 지울 때. community가 지운 앱의 표 · 함수를 치우고 웹이 화면을 다시 읽는다)
결재한 공개의 결과: 성공이면 `blog.post.published`에 `approvalId`·`outcome: 'done'`이 붙고(사람의 공개에는 없다), 실패면 `blog.post.publish_failed` (postId, approvalId, outcome: 'failed', error, 임시 글이 바뀐 것이면 `currentVersion`(2026-12-01). 글 상태는 싣지 않아 사본을 고치는 데 쓰지 않는다). task가 받아 작업을 끝낸다.

`blog.page.changed` (v1: pageId, name, currentSeq, visibility. 페이지가 생기거나 판이 붙거나 보이는 판 · 공개 범위 · 제목 · 방향이 바뀔 때. 화면의 변경 신호로 쓴다)
`blog.issue.published` (v1: issueId, menuId, number, title, 결재한 발행이면 approvalId · outcome done) · `blog.issue.publish_failed` (issueId, approvalId, outcome failed, error). 결재 결과는 task가 받아 작업을 끝낸다. 호와 함께 공개된 글마다 `blog.post.published`도 난다 (approvalId 없이)
`blog.setting.changed` (v1: approvalId, outcome, error?. 승인한 블로그 메뉴 설정 바꾸기의 결과, 2026-11-15 D: `MenuEdit` · `BlogSettings`, 관리자의 만들기 · 고치기와 같은 줄. 종류는 만들 때만)
`blog.page.pending` (v1: pageId, title, seq. 공개 페이지에 확인 대기 판이 생김) · `blog.page.shown` (v1: pageId, seq. 대기 판을 보임). 받는 모듈은 없고 알림(`BlogNotices`)만 만든다
`blog.app_code.added` (v1: appId, name, seq, source, pending, taskId. 앱 코드의 새 버전, 공개 앱이면 pending → 확인 알림. AI 작업이 만든 버전이면 taskId: task가 대화의 일이면 결과 카드에 공개 승인을 싣는다) · `blog.app_code.shown` (v1: appId, seq, order, settled, 선언(members · tables · functions …). 보이는 버전이 바뀜, settled면 확인 알림 읽음. order는 이 저장 뒤의 앱 줄 version으로 보일 때마다 커진다(되돌리기도): 받는 쪽은 seq가 아니라 order로 늦게 온 사건을 가린다, 2026-11-29) · `blog.app_code.refused` (v1: appId, name, taskId, error. AI 작업의 결과로 버전을 만들지 못함 → 알림). `added`는 task가 받는다 (결과 카드), 나머지는 받는 모듈이 없다

받는 이벤트: `task.approval.granted`는 받지 않는다. 승인을 거치는 일(`blog.post.publish` · `blog.issue.publish` · `blog.app_code.show` · `blog.app.publish`)은 모두 능력이라 task가 `runApproved`를 부른다 (Moida 2 S1, `CoreWorkers.expect`는 task가 적는다).
`task.page.built` (taskId, runId, pageId, title, note, files): 페이지의 새 판. 두 번 받아도 판은 하나다 (`page_revisions`의 `UNIQUE(page_id, run_id)`와 `PageRepository.hasRun`)
`task.app_code.built` (taskId, runId, appId, note, files): 앱 코드의 새 버전 (스토어 1-6). 두 번 받아도 버전은 하나다 (`UNIQUE(app_id, run_id)`와 `AppCodeRepository.hasRun`). 그사이 다른 버전이 생겼으면 409로 다시 받는다

## 써도 되는 모듈
platform. vault는 가져오지 않는다 (리팩토링 R3b): 스크랩의 세션은 platform `Lookups`의 `session`으로 묻는다 (글은 wiki와 잇지 않는다, 2026-12-01) (`modules.json`의 lookups.asks, 경계 검사가 맞춰 봄). 대화마다 글 하나는 task의 `chat-tasks`로 묻는다 (2026-12-01). 거꾸로 앱 이름은 `Lookups`의 `app`으로, 글의 지금 버전은 `post-version`으로, 작업들이 만든 초안은 `task-drafts`로(2026-12-01) 준다 (스토어 2단계, `AppQuery.names`: 관리자는 공간의 앱, 그 밖은 공개 앱. task가 대화의 앱을 확인한다). 회원 글 앱은 `community-app`(같은 규칙에 선언서의 community만, community가 묻는다, 스토어 3-1). 앱을 지우기 전에 community의 `app-members`(남은 회원) · `app-rows`(남은 앱 데이터 줄)를 묻는다 (2026-11-23, 나눔 2026-11-27)

## 지켜야 할 것
- 글은 wiki와 잇지 않는다 (2026-12-01, 원칙 4): 대표 · 참고 wiki 칸 · 표가 없다. 옛 백업의 `moida_main_wiki` · `moida_ref_wikis`는 읽고 버린다
- 한 번의 저장에 공개 글의 이벤트는 하나다: 마지막 모습만 싣는다 (`Post.announceUpdate`)
- 세션 첨부를 사진으로 쓸 때는 vault Query로 파일 해시를 받아 blog의 `assets`로 복사한다
- 판(post_revisions)은 추가만 한다. 제목·본문이 바뀔 때만 새 판, 주소·태그·정렬·공개 범위는 글에 둔다
- 공개 범위: 임시(draft) · 공개(published) · 링크만(unlisted). 방문자 목록에는 공개 글만, 주소로는 공개·링크만. 임시·휴지통 글은 방문자에게 404
- 방문자에게 보이는 것은 앱도 공개여야 한다 (스토어 1단계): 글 · 메뉴 · 호 · 사진은 든 앱이 공개, 페이지는 앱 밖이거나 앱이 공개. 각 Query의 방문자 조건(`a.visibility = 'public'`)이 거른 뒤에 세고, 아니면 없는 것과 같은 404. 앱에 없는 글은 공개 · 링크만으로 바꾸지 못한다 (`Post.changeStatus` · `PostPublish.problemOf` + DB CHECK). 메뉴 · 호에 올린 글은 그 메뉴의 앱에 든다 (`Post.placeIn` · `joinIssue` + DB 외래키 `(menu_id, app_id)`)
- 공개 범위 바꾸기·휴지통·공개된 글 고치기는 주인만 (`Post`가 막는다). AI 도구의 글쓰기 권한은 임시 글까지
- 주인이 아닌데 공개하는 길은 `Post.publishApproved` 하나다: `action`이 `blog.post.publish`인 `ApprovedActor`만 받고 공개만 한다
- 결재한 공개는 올린 버전과 지금 버전이 같을 때만 한다. 임시 글이 바뀌어 막혔으면 실패 결과에 `currentVersion`을 실어 task가 그 버전으로 승인을 다시 올리게 한다 (`PostPublish.retargetOf`, 2026-12-01). 글의 지금 버전은 Lookups `post-version`(`PostQuery.versions`, 공간의 휴지통 밖 글)으로 task에 준다. AI가 처음 만든 글은 그 작업 id를 `posts.made_by_task`에 남기고(`Post.open`, 작업 토큰의 `Actor.runTask`), 작업들이 만든 아직 공개하지 않은 초안은 Lookups `task-drafts`(`PostQuery.draftsOf`, 서버 · 관리자만, 답의 열쇠는 글 id)로 준다 (2026-12-01: 다시 맡긴 회차가 새 초안을 만들지 않고 고치게). 같은 결재가 다시 오면 `platform.idempotency`에 남긴 첫 결과를 그대로 다시 낸다 (공개 뒤에는 버전이 달라 다시 판단하면 실패가 된다). 대상이 없어도 실패를 내야 작업이 끝난다: 예외로 던지면 에이전트가 되풀이하다 멈추고 작업은 끝나지 않는다
- AI 도구의 초안(`saveDraft`)은 제목 · 본문의 비밀값을 판이 되기 전에 지운다 (platform의 `SensitivePolicy`). 주인이 편집기로 쓴 글은 지우지 않는다 (사람이 정한 것)
- 기기와 에이전트가 쓴 판의 `actor_type`은 `ai`. `request_id`는 AI가 만들어서 에이전트는 작업마다 따로 센다
- 사진의 공개 여부는 파일이 아니라 그 파일이 붙은 글로 정한다: 공개·링크 공개 글 하나에라도 붙어 있으면 누구나, 나머지는 주인만. 임시·휴지통 글의 사진은 방문자에게 없는 파일과 똑같이 404
- 파일은 트랜잭션 밖에서 쓴다. 파일이 먼저고 행이 나중이다. 행 없이 남은 파일은 다시 올리면 그대로 쓰인다
- 파일을 가리키는 칸(`assets` · `posts.cover_blob_hash` · `basket_items`)은 `BlobStore.registerUse`로 등록해 둔다 (`AssetQuery` · `BasketQuery`의 `usedBlobs`). 새 칸을 만들면 함께 등록한다: 빠뜨리면 platform이 그 파일을 지운다
- 페이지의 파일은 AI가 만든 것이라 믿지 않는다. 바깥 주소의 답에는 늘 격리 머리글을 붙인다 (`PageSiteAnswer.CSP`: `sandbox`에 `allow-same-origin`을 넣지 않는다. 넣으면 페이지의 스크립트가 주인의 로그인으로 API를 부른다). 형식은 파일 이름의 확장자로만 정하고 `nosniff`
- 앱 코드는 사람이 올리거나 AI가 만든 것이라 믿지 않는다 (스토어 1-6). 서버는 파일을 실행하지 않고 내보내기만 하며, 파일의 답에는 늘 격리 머리글(`PageSiteAnswer.CSP`)을 붙인다. HTML은 파일로 내보내지 않는다 (데이터 블록을 넣는 화면으로만). 방문자 화면의 데이터는 누가 보든(관리자 · 토큰도) 방문자 데이터다: 초안은 미리 보기에도 없다
- 페이지는 비공개가 기본이다. 방문자와 기기에게 비공개 페이지는 없는 페이지와 똑같이 404이고, 공개는 주인의 `edit`만 한다 (AI · 기기가 공개하는 길은 없다)
- 격리된 페이지 안에서는 쿠키가 실리지 않는다. 비공개 페이지의 딸린 파일은 보기 표(`PageTicket`, 서버 키로 봉인, 30분, 그 페이지 하나)가 든 주소로 받는다. 표 주소는 `no-referrer`로 밖에 실리지 않게 한다 (격리된 페이지는 애초에 Referer를 보내지 않는다. 브라우저로 확인. 머리글은 격리를 모르는 브라우저에 대비해 둔 것이다)
- 판(page_revisions)은 추가만 한다. 되돌리기는 `current_seq`를 옮기는 것이다. 판이 가리키는 파일은 `BlobStore.registerUse`(`PageQuery.usedBlobs`)로 지켜서, 결과물을 지워도 페이지는 남는다
- SVG는 스크립트를 담을 수 있어 받지 않는다. 형식은 요청 머리글이 아니라 파일의 앞부분으로만 정한다
- 소재에는 비공개 자료가 담긴다. REST는 주인만(`assertOwner`, write 권한 기기도 안 된다), MCP는 write 권한으로만 읽는다. 기기가 담는 길은 `keep_page` 하나(upload, 링크만). 링크는 http·https만
- 세션·글을 담을 때는 트랜잭션을 열기 전에 Query로 있는지 확인한다
- 방문자는 공간을 모른다: MVP는 공간 하나라 방문자 읽기는 공간으로 거르지 않는다 (공간이 여럿이 되면 Guard가 주소로 정한다)

## 하지 말 것
- vault의 Service 호출이나 vault 테이블 SQL 접근 (읽기는 vault Query로만)
- vault와 한 트랜잭션에 묶기 (복원만 예외다: platform의 `ArchiveRestoreService`가 트랜잭션을 열고, blog는 자기 스키마에만 쓴다)
