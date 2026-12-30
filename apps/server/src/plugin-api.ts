// 플러그인이 가져다 쓸 수 있는 유일한 입구. 플러그인 서버 파일은 이 파일만 import한다 (pnpm check가 막는다).
// 여기서 내보내는 것을 바꾸면 플러그인 API 버전(MOIDA_PLUGIN_API)과 docs/객체설계.md 12장을 함께 고친다.
// 0.2 (2026-11-08): 기능 패키지 — 동작(Read · Command)과 일하는 자리(Work: 자기 스키마의 조건 규칙), 오류
// 0.3 (2026-11-10): work.leased(id) — 러너가 부른 도구를 그 러너가 임대를 쥔 일(LeasedWork)에 묶는다 (code-github)
// 0.4 (2026-11-14): LeasedWork의 대상(targetKind · targetId · targetVersion) — 작업이 가리키는 패키지의 줄 (browser-tabs의 사이트 · 클릭)
// 0.5 (2026-11-16): LeasedWork의 지시(instruction) — 되풀이되는 일 알아채기 (browser-tabs의 사이트 도구 제안)
// 0.6 (리팩토링 R2): ValueList — 생성된 값 목록(tables.ts의 `as const`)으로 글자를 좁힌다
// 0.7 (2026-11-19): LeasedWork의 관리자가 쓴 지시(ownerText) — browser-tabs의 로그인 카드가 믿는 주소인지 본다
// 0.8 (2026-11-21): actor.runTask() — 에이전트(작업 토큰)가 부른 도구를 지금 하는 일에 묶는다. 결과 이벤트의 outcome continue —
//     결재를 기다리던 작업을 다시 대기열로 (browser-tabs의 누르기 계획: 계획을 승인하면 같은 일이 이어서 누른다)
// 0.10 (2026-11-23): work.sendChat — uses의 chat을 허락받은 쓰기 동작이 관리자의 대화에 말을 넣는다 (ChatSent, messenger-telegram)
// 0.11 (2026-11-25): work.place · AttemptLimiter · TooManyRequests — 방문자가 부르는 동작이 곳(IP)마다 횟수를 센다 (map의 찾기)
// 0.12 (2026-11-26): platform.notice.sent 이벤트 — 푸시로 가는 알림(같은 때 · 같은 묶음)을 플러그인도 받는다 (email)
// 0.13 (2026-11-26): work.lookup(app · app-id · app-url, uses의 lookup:<종류>) — 공개 앱의 이름 · 주소로 id · 바깥 주소를 묻는다.
//     반복 작업의 run(own) — 자기 동작(SYSTEM, api 없이도 등록)을 서버 자신으로 불러 바깥 호출 앞뒤를 짧은 트랜잭션으로 나눈다.
//     웹 자리 store.after — 스토어 첫 화면 아래 (email의 앱 소식 구독)
// 0.14 (2026-11-26): provideMail(BaseMailer, uses의 mail) — 코어의 확인 메일(가입 · 비밀번호 다시 정하기의 인증코드)을 보내는 길 (email)
// 0.15 (2026-11-27): lookup:news-address — 소식 메일을 받기로 한 계정의 메일(계정 id → 메일). 서버 자신의 동작(이벤트 · 반복 작업)에서만 묻는다 (email)
// 0.16 (2026-11-27): moida.own() — 이벤트 처리기 · 확인 메일 · 관리 동작도 자기 동작을 부른다 (email의 MailGate)
// 0.17 (2026-11-28): 앱 모듈 — work.appId(앱 도메인 · 공통 앱 도메인으로 온 요청의 앱), 목록 파일 app(앱마다 설정 칸 · 한도 · 사용량 동작).
//     앱은 moida.json의 modules에 적은 플러그인만 moida.js에 붙는다 (docs/스토어.md 15장)
// 0.19 (2026-11-29): Operation.FUNCTION — 앱 함수만 부르는 동작 (REST · MCP로는 없는 것과 같다).
//     lookup:member-address — 회원 알림 메일을 받기로 한 회원의 메일(회원 id → 메일). 서버 자신의 동작에서만 묻는다 (email의 notify)
// 0.18 (2026-11-29): EventStream — api 동작이 흘려보내기를 돌려주면 REST 입구가 SSE로 열어 둔다 (browser-tabs의 화면: 긴 물음 대신)
// 0.22 (2026-12-01): lookup:member-news-address — 앱 소식 메일을 받기로 한 회원의 메일(회원 id → 메일, 서버 자신만).
//     lookup:post-public — 공개 앱에 공개된 글(글 id → 주소). work.appSpaceId — 앱 함수가 부른 동작의 그 앱의 공간 (email의 앱 소식)
// 0.23 (2026-12-01): lookup:member-name — 회원 id → 닉네임 (관리자의 동작 · 서버 자신만, email의 앱 구독자 탭).
//     목록 파일 app.tab — 앱 관리에 플러그인의 탭 하나 ({ name, page }, page는 web/ 안의 화면, props에 appId)
// 0.20 (2026-11-29): moida.site() — 이 Moida의 바깥 주소(웹 주소 · 공통 앱 도메인, SiteOrigins). 설정 type url — https://호스트만
//     (email의 메일 링크가 다른 서버 주소로 가던 것)
// 0.25 (2026-12-02, Moida 2 찾기): work.noteSource(uses의 source) — 에이전트가 부른 동작이 그 일의 출처 장부에 검색어 · 읽은 페이지를
//     남긴다 (browser-tabs). SourceTier — 주소의 출처 등급 (공식 · 원문 · 언론 · 커뮤니티 · 모름)
// 0.26 (2026-12-02, Moida 2 S5c 블로그 → 앱): lookup:post-public을 lookup:row-public으로 — 공개 앱의 공개하는 표에서 공개한 줄
//     (줄 id → 앱 안 주소). 글 이벤트 blog.post.*는 없어지고 처음 공개한 줄은 community.app_row.published { appId, table, rowId, title, summary, path }
// 0.27 (2026-12-04, 검색 구독 메일): BaseMailer.sendLetter(Letter) — 구독한 사람 한 명에게 가는 소식 한 통(마크다운 · 원클릭 해지).
//     메일 플러그인은 소식 몫(한도의 80%) 안에서 보내고 닿으면 'blocked'를 돌려준다 (email)
// 0.28 (2026-12-05, 검색 S9 호스팅 지우기): 앱 · 커뮤니티와 함께 뺐다 — work.appId · work.appSpaceId · work.lookup(uses의 lookup:<종류>),
//     Operation.FUNCTION, 목록 파일 client · app · web(화면 자리 store.after). 위 0.13 · 0.15 · 0.17 · 0.19 · 0.22 · 0.23 · 0.26의 그 칸은 지난 기록이다
// 0.29 (2026-12-06, 콘솔 U): 목록 파일 menu.aside(web/ 안의 옆 칸 화면, 독에 칸이 생긴다)와 설정 칸의 group(화면에서 칸을 묶는 이름, 40자).
//     콘솔 화면(menu.page)은 props.settings로 자기 설정을 읽고 고친다
// 0.30 (2026-12-06, M1): moida.credential(종류)(uses의 credential:<종류>) — MCP 목록에 넣은 바깥 서비스의 토큰을 쓸 때마다 빌린다
//     (PluginCredential.token(공간 id), 없으면 null). 목록 파일 moved — 설정에서 뺀 이름 → credential:<종류>, 시작할 때 옛 값을 넘기고 지운다
// 0.31 (2026-12-06, K3b-2): work.sendBackApprovals(공간, 대상 종류, 대상 id, 동작, 정한 쪽 id, 고칠 말) — 패키지의 판단으로
//     기다리는 결재를 수정 요청(agent_decided)으로 돌려보내 그 작업이 다시 하게 한다 (code-github의 PR 검토 fix). 승인 · 실행은 못 한다
// 0.32 (2026-12-06, G2 벤치마킹 판): work.keepImage(그림) — 읽기 동작(트랜잭션 없음)에서 에이전트의 일이 가리키는 작업에
//     그림 하나를 파일 결과물로 남긴다 (RoomImages, 작업을 가진 workshop이 등록). 같은 requestId는 한 번만 (browser-tabs의 browser_read_keep)
// 0.33 (2026-12-07, 코드작업.md 9f): 일 요청 이벤트(task.task.requested)의 parentId — 요청한 작업 아래에 연다(같은 공간의 끝나지 않은 작업).
//     결과 이벤트의 awaitsSubtask(outcome continue와 함께) — 승인을 올린 작업이 대기열 대신 그 하위 작업을 기다린다 (code-github의 코드 작업 열기)
// 0.34 (2026-12-07, 코드작업.md 9e): 일 요청 이벤트의 parentWaits(parentId와 함께) — 에이전트가 도구로 연 일을 그 에이전트의 작업이
//     기다린다 (돌고 있으면 waiting(subtasks), 끝나면 깨어 결과를 받는다. code-github의 code_analyze)
// 0.35 (2026-12-07, 코드작업.md 9h): work.projectHere() · work.linkProjectRepo(공간, 프로젝트, 저장소 id, replace) (uses의 project:repo) —
//     에이전트의 일이 가리키는 프로젝트를 보고, 쓰기 동작의 트랜잭션에서 거기 저장소를 잇는다. 다른 저장소가 이어져 있으면
//     replace(사람이 승인한 바꾸기)일 때만 바꾸고 아니면 taken (ProjectRepos, 프로젝트를 가진 task가 등록. code-github의 repo_link)
// 0.36 (2026-12-09, 정리): 지운 기능만 쓰던 것을 뺐다 — BaseMailer.sendLetter · Letter(0.27, 뉴스레터), SourceTier(0.25, web-search),
//     AttemptLimiter(0.11, map), VisitorActor(앱 · 커뮤니티의 방문자), work.sendChat · ChatSent · uses의 chat(0.10, 텔레그램).
//     위의 그 줄은 지난 기록이다
// 0.38 (2026-12-16, 새 방향 정리): work.sendBackApprovals(0.31, AI PR 검토) · work.keepImage(0.32, 작업장의 그림)를 뺐다
// 0.39 (2026-12-16, R4): 메일 플러그인을 지우며 provideMail · BaseMailer(0.14) · uses의 mail · platform.notice.sent 이벤트(0.12)를 뺐다
// 0.40 (2026-12-23, O6a, 허브.md 5w): work.follow (uses의 chat:follow) — 쓰기 동작에서 PR을 연 세션에 회차 하나를 넣고(turn),
//     그 컴퓨터의 앱에 그 브랜치의 올리기를 부탁하고(push · drop), 관리자에게 알린다(tell). 같은 requestId로 다시 부르면 지금 상태
// 0.41 (2026-12-24, O6b, 허브.md 5x): work.follow.turn이 떨어진 검사(kind ci) 말고 리뷰 의견(kind review)도 받고,
//     상태와 함께 그 회차의 일 id를 준다 ({ state, taskId }). code-github의 code_review_answer가 그 일의 부름만 받는다
// 0.42 (2026-12-29, 허브.md 5d-4): work.follow.onDevice — 부른 앱의 컴퓨터에서 일하는 세션인가. Forbidden. 목록 파일 api의 /app/… 경로는
//     앱 기기의 토큰으로 부른다 (동작의 allow는 Actor.HUB). code-github가 앱에서 PR을 연다
// 0.43 (2026-12-30, 허브.md 5d-7): work.openProject(공간, 이름, 저장소 id) (uses의 project:repo) — 쓰기 동작의 트랜잭션에서 그 저장소의
//     프로젝트를 연다. 이미 있으면 그것 ({ projectId, created }). code-github가 앱에서 가져온 저장소를 등록한다
export {
  ActionResult,
  Actor,
  ArchiveFile,
  type ArchiveRestoreService,
  BaseAction,
  BaseGateway,
  BaseHandler,
  BaseJob,
  BaseLogin,
  BasePlugin,
  Command,
  Conflict,
  DomainError,
  DomainEvent,
  EventStream,
  ExternalFailure,
  type FollowAsk,
  type FollowPush,
  Forbidden,
  type How,
  InvalidRequest,
  LeasedWork,
  LoginIdentity,
  NotFound,
  Operation,
  type OwnCall,
  OwnerActor,
  type PluginContext,
  type PluginCredential,
  type PluginSource,
  type ProjectHere,
  type ProjectLinked,
  Read,
  type RequestFields,
  type RowOf,
  Rule,
  RuleViolation,
  type SiteOrigins,
  type StreamEvent,
  SystemActor,
  TableColumns,
  type ToolAnswer,
  TooManyRequests,
  ValueList,
  type Where,
  Work,
} from './modules/platform';
