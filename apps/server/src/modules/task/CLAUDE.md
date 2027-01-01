# task 모듈

## 하는 일
에이전트가 일하고 주인이 결재하는 구조. 러너가 일을 빌려 가고, 위험한 동작은 결재를 거치고, 결과가 오면 작업을 끝낸다.
설계는 docs/객체설계.md 13장, API는 docs/API설계.md, 표는 docs/테이블설계.md 6장.

폴더마다 한 줄이다. 흐름 · 규칙의 자세한 설명과 날짜별 기록은 [docs/task모듈.md](../../../../../docs/task모듈.md)에서 폴더 이름 · 클래스 이름으로 찾는다. 코드를 바꾸면 그 문서의 항목도 함께 고친다.

| 폴더 | 하는 일 (중심 클래스) |
|---|---|
| `agent/` | 에이전트 · 대표 Moda(`AgentLead`, 에이전트는 Moda 하나 · 옛 역할 에이전트 치우기 `LeadOnly`, 2026-12-14) · 휴지통 · 모델 · 강도(`AgentRuntime`, 상한 `ModelTier`) · 커넥터 허락(`AgentScopes`) |
| `external-tool/` | 원격 · 로컬 MCP 커넥터(`ExternalTool`, `LocalMcp`): 토큰 잠금, 연결 확인 일 `tool_check`, 도구 바뀜 감지, OAuth 로그인(`OAuthLogin` · `OAuthLoginService`), GitHub 자격(`GithubCredential`), 추천 커넥터(요청 권한 `oauth_scope`), 사람이 직접 할 도구 끄기(지우기 · 보내기 · 결제 · 배포, `ToolRisk` · `ToolCatalog.blocked`), 켠 원격 MCP의 호스트를 서버 러너의 나가는 프록시 파일에(`EgressHostsJob`, 2026-12-12), 앱의 일에는 토큰 대신 서버가 이어 주기(`ConnectorRelayService`, `/mcp/x/<이름>`, 2026-12-25) |
| `api-connector/` | MCP 없는 REST API를 정의서로 붙이기(`ApiConnector` · `ApiSpec`, MCP `propose_api` · `api_run`, 추천 MCP가 있는 서비스의 주소는 거절 `ConnectorPresets.assertNoPresetFor`), 키 잠금, 부르기(`ApiCall`)의 하루 한도 · 승인 |
| `tool-finder/` | 공식 MCP 레지스트리의 사본을 매일 받고(`RegistryCopyJob`) 거기서 찾기 (`find_tool`, 붙이지 않음) |
| `connect/` | 이름 · 주소로 연결 찾아 더하기 (docs/MCP.md 13장). 아는 서비스와 분류(`KnownServicesQuery`, 둘러보기)는 `service-names.json` 하나가 원본. "공식"은 게시자 도메인과 주소가 모두 그 서비스의 것일 때만 |
| `chat/` | 대화(`Chat` · `ChatTalk`): 회차 · 이전 대화 줄이기(`ChatHistory`) · 앞 회차 당겨 읽기(`ChatReadQuery`, MCP `chat_read`, S1c) · 일하는 중에 보낸 말(`ChatSays`: 도는 AI에게 전하고 읽었는지 적는다, docs/허브.md 5g-2) · 소식(`ChatUpdates`) · 결과 카드(`ChatResult`) · 검토 루프(`ReviewLoop` · `ModaCheck`) · 시안(`TurnDrafts`) · 목표 확인(`TurnBrief`) · 프로젝트로 열기 물음(`TurnProjectOffer`) · 받을 것(`TurnDeliver`) · 중간 판단(`DecisionNote`) · 거두기(`ChatWithdraw`) · 실시간 보기(`RunLiveBoard`, 메모리, MCP `run_live` · SSE `api/chats/:id/live`) · 휴지통. 만들 때 일할 컴퓨터 `target`, 목록 줄의 `last`(작업 화면 C2) · `ask` · `kids`(O1 2026-12-22) · 작업 폴더(`work_dir`, L1 2026-12-20: `ChatFolderQuery`가 platform `HubFolders`로 쓰기 권한을 보고 `GET api/hubs/:id/folders`를 낸다, 일의 `payload.chat.workDir`, 하위 일이 물려받는다, 서버로 옮기면 비움) · 사본(O2 2026-12-22, docs/허브.md 5n: `ChatPlace`가 대화의 자리(컴퓨터 · 폴더 · 사본)를 정하고, `ChatCopyService`가 `hub.workspace.changed`를 받아 `work_path`를 채운다. 비어 있는 동안 `ChatPauseRepository`가 일을 붙잡는다) · CI 실패 고치기 회차(`ChatPullFix`: platform `ChatFollows`에 등록, 관리자의 말이 아니라 `ci`, O6a) |
| `verdict/` | 검토 판정 기록과 성적표 (`Verdict`) |
| `decision/` | 판단 기록과 그 점수 (`Decision` · `DecisionOutcome` · `DecisionLog`, MCP `decision_note` · `decisions` · `turn_stop`) |
| `setting-change/` | 대화로 설정 바꾸기 (`get_settings` · `propose_setting`, `SettingChanges`) |
| `todo-card/` | 할 일 카드 (만들기 · 덧붙이기는 MCP `todo_offer`, 시작 · 닫기는 사람: 웹의 API나 Moida 앱의 화면(권한 `hub`의 `todo_cards` · `todo_start` · `todo_act`, AI에게 열지 않는다), docs/허브.md 8q) |
| `schedule/` | 스케줄 · 자동화 레시피 · 건강 검사 (`Schedule` · `SchedulePolicy`), 일할 컴퓨터가 꺼져 있을 때(`ScheduleWhen`) |
| `schedule-run/` | 스케줄 한 차례의 결과 (`ScheduleRun`, 추가만. MCP `run_result` · `run_held`, docs/허브.md 8r장) |
| `task/` | 작업 상태(`Task`) · 빌려 주기(`JobService` · `LeasePolicy`) · 위임(`DelegationPolicy` · `SubtaskWait` · `SubtaskAfter` · `SubtaskVerify` · `SubtaskOrder`) · 계획(`TaskPlan`) · 진행 장부(`ProgressLedger`) · 지시서(`TaskBrief`) · 엔진(`TaskEngine`) · 성적(`TaskScore`) · 대표 ↔ 에이전트(`LeadTalk`) · 피드백 배우기 · 에이전트 없는 일 · 휴지통 |
| `skill/` · `skill-use/` · `skill-draft/` | 러너 스킬의 콘솔 판(`Skill` · `SkillFiles`) · 지시문 틀(`PromptTemplates`) · 역할별 스킬 고르기(`SkillChoices`) · 제안 · 시범(`SkillPilot` · `SkillTrial`) · 바깥 스킬 가져오기 |
| `skill-lesson/` | 스킬의 교훈 한 줄과 도움 · 해로움 세기 (`SkillLesson`, `LessonLines`) |
| `capability/` | 능력 부르기: 바로 하기 · 승인 뒤 하기 (`CapabilityService`) |
| `source/` | 출처 장부 · 결과의 출처 검사 (`Source`, `ClaimCheck`) |
| `profile/` | 나에 대한 기록 (`ProfileNote`) |
| `project/` | 프로젝트 · 지도 · 지금 자리 `here` · 저장소 창구(`ProjectRepoLink`) · 화면 읽기(`ProjectBoardQuery`) · 프로젝트로 열기(`ProjectStart`, 대화의 `ProjectOfferService` · MCP `project_offer`) |
| `hook/` | 에이전트 훅 · 막힘 기록 (`HookSet` · `HookRules` · `HookBlock`) |
| `approval/` | 결재(`Approval`) · 같이 하기(`HelpWait`) · 고를 안(`DecisionAsk`) · Moda가 정하는 승인(`ModaApprove`) |
| `usage/` | 구독 사용률(`PlanUsage`) · 실행 비용(`RunUsage` · `AiPrice` · `RunCost`) |
| `ai/` | AI 도구 로그인(`AiLogin`) · 엔진 목록(`engines.json`, `Engines`) · 웹 로그인 `ai_signin` |
| `runner/` | 러너 상태 · 동시 일 수 (`Runner`). 러너는 서버 러너 · 코드 칸 · Moida 앱 안 러너(`hub_id`, M2 2026-12-20)이고 에이전트를 묶지 않는다 (R7, 2026-12-16) |
| `output/` · `output-share/` | 결과물 올리기 · 내려받기 · 휴지통(`Output` · `OutputPolicy`) · 공유 링크(`OutputShare`) · 찾기의 결과물 몫(`OutputFindQuery`, 대화 몫은 `chat/`의 `ChatFindQuery`, platform `FindQuery`에 등록, 2026-12-12) |
| `web/` | 주소 읽기 `read_url`(`WebQuery` · `WebReach`) · 링크 미리보기 |
| `inbox/` | 나를 기다리는 것 (MCP `inbox`, 브라우저 확장의 배지, 읽기만) |

없앤 것 (표만 기록으로): 목표 나무 `goal/` · 목표 실행 `goal-run/`(2026-11-28), 검수 승인 `reviewer_approves`(2026-12-05).

팀원의 대화 (O5a 2026-12-23, docs/팀.md): `chats.owner_id` · `tasks.owner_id`(트리거가 물려준다, 코드에서 넣지 않는다). 읽기는 팀 전체, 쓰기는 `assertOwns`. 컴퓨터는 자기 것만(`ChatFolderQuery.assertAim`)이고 서버 러너는 팀원의 일을 빌리지 않는다. 검토 루프 · 후보 견주기 · 승인은 관리자의 대화에만 있다. 팀원의 앱이 쓰는 MCP 도구는 `team = true`를 단 것뿐이다

하던 회차에 폴더 붙이기 (2026-12-31, docs/허브.md 5d-11장): 도구 `work_in_folder`(`chat/work-folder.service.ts`)가 대화에 폴더 · 사본을 붙이고 같은 일을 `paused`로 되돌려 다시 빌려준다. 새 일이나 새 회차를 만들지 않는다. 그 회차를 맡은 에이전트만 부르고 `TaskKinds.outside`의 일에는 없다

이어받은 대화 (O5c 2026-12-23, docs/팀.md 8장): `chats.taken_*`가 원본(대화나 세션)과 그 회차. 앞 이야기는 베끼지 않고 `JobContextQuery`가 일을 빌려줄 때 `ChatTakenQuery.payloadOf`로 붙인다(`ChatTaken`: 5단계까지 거슬러, 줄의 `from`은 `taken*`라 관리자의 말이 아니다). 원본의 것(권한 · 승인 · 모델 · 폴더)은 아무것도 옮기지 않는다. 카드 · 관계는 `ChatTakeoverQuery`, 원본의 컴퓨터에는 platform `HubRepos`로 수만 묻는다.

코드와 표를 함께 지운 것 (2026-12-16, 새 방향 R1~R3, 마이그레이션 `20261216110000_drop_retired_tools`): 골든 `golden/` · 설정 견주기 `config-trial/` · 프로젝트 도구 `project-tool/` · 끝까지 모드 `project-run/` · 바깥 에이전트 `outside-agent/` · 웹에서 찾기 `web-find/` · Moda 고치기 `self-fix/` · 바깥 연결 키 `service/`, 일 종류 make · outside · room_review · room_retro · code_review · web_find · self_fix, 캘린더 창구. 남아 있던 그 종류의 열린 일 · 승인은 마이그레이션이 취소했다.
일감 `work-item/` · 일감 설계서와 프로젝트의 종류 · 앱 · 배포 칸도 지웠다 (2026-12-16 R5, 마이그레이션 `20261216130000_slim_projects`): 프로젝트는 대화 묶음 · 이어 둔 저장소 · 폴더다.

파일 구조 (객체설계 6장): `<이름>.ts` · `.view.ts` · `.input.ts` · `.service.ts` · `.query.ts` · `.api.ts` · `.tool.ts` · `.repository.ts`.
엔티티는 `TableEntity`(platform)로 표 한 줄을 들고 바뀐 칸을 기억하고, Repository(`TableRepository`)는 그 칸만 저장한다. 칼럼을 아는 곳은 `task.tables.ts`, Entity의 `RULES`, Input의 `COLUMNS`, View의 `toJSON`이다.
도구 모양은 docs/API설계.md 4장이 원본이다. `report_progress`는 기록을 모아 받고, 러너가 쓰므로 바꾸면 `apps/runner`도 함께 고친다.

## 소유 데이터
스키마 `task`: projects, hook_sets, hook_blocks(추가만), agents, agent_revisions(추가만), verdicts(추가만), skill_lessons(글 · 스킬 · 번호는 고치지 않음), skill_lesson_marks(추가만), external_tools, api_connectors, api_calls, chats, chat_updates(추가만), goals, schedules, todo_cards, tasks, task_events(추가만), task_runs(추가만, model · cli_session · resumed · work_from · work_to만 한 번), approvals, plan_usage, ai_logins, runners, skills, skill_revisions(추가만), skill_uses(추가만), skill_drafts(글은 고치지 않음), outputs, output_shares, decisions · decision_outcomes(추가만), chat_pauses, goal_runs · goal_rounds(2026-11-28 없앤 목표 실행의 기록, 쓰지 않음)

## 데이터 묶음
- 할 일 카드: todo_cards (시작은 새 대화의 `Chat.open`과 같은 트랜잭션)
- 에이전트: agents + agent_revisions (설정 판은 `settings_revision`. 보고 라인 `reports_to`는 2026-11-21에 지웠다)
- 외부 도구: external_tools (허락은 에이전트의 `external_tools`라 에이전트 묶음에 저장한다)
- API 커넥터: api_connectors / API 부르기: api_calls (커넥터를 지우면 함께, 결과물은 결과물 묶음에)
- 대화: chats + chat_updates + chat_pauses (회차 · 덧붙인 말의 답은 tasks의 줄이라 작업 묶음에 저장한다)
- 판단: decisions + decision_outcomes (`DecisionLog`가 부르는 쪽 트랜잭션에서 쓴다: 맡기기 `TaskService.delegate`, 결과 카드 `ChatResultService`, `turn_stop`)
- 목표 (2026-11-28 없앰): goals는 기록으로만 남는다
- 스케줄: schedules (에이전트 하나에 여럿, 담당 없이 자동 배정도)
- 작업: tasks + task_events + task_runs (빌려 줄 때마다 규칙 판 한 줄)
- 스킬: skills + skill_revisions
- 고른 스킬: skill_uses (점수의 근거, 일 하나 · 스킬 하나에 한 줄)
- 스킬 제안: skill_drafts (받아들이면 스킬 묶음에 콘솔 판을 같은 트랜잭션에서 쌓는다)
- 결과물: outputs (파일은 platform.blobs를 값으로)
- 결과물 공유: output_shares (결과물을 바로 지우면 함께 지워진다, 외래키 CASCADE)
- 목표 실행 (2026-11-28 없앰): goal_runs + goal_rounds는 기록으로만 남는다 (쓰는 코드 없음)
- 결재: approvals
- 판정: verdicts (판정 작업 · 판정받은 에이전트는 tasks · agents의 줄을 가리킨다)
- 스킬의 교훈: skill_lessons + skill_lesson_marks (세기의 근거는 교훈과 함께 저장한다. 판정을 남기는 `VerdictService`가 같은 트랜잭션에서 센다)
- 구독 사용률: plan_usage (창마다 마지막 값 하나. `window`는 Postgres 예약어라 열은 `period`, API는 `window`)
- AI 로그인: ai_logins (공간과 도구마다 한 줄)
- 러너: runners (러너 기기마다 한 줄, 처음 닿을 때 생긴다)
- 프로젝트: projects (대화의 `project_id`는 대화 묶음에 저장한다)
- 훅: hook_sets / 훅 막힘: hook_blocks (쌓기만)

## 공개 API (`index.ts`)
`TaskModule`, `TaskTools`(mcp 모듈이 모아서 연다. 도구 클래스 목록 `TaskTools.PROVIDERS`를 `TaskModule`이 providers에 펼친다), `TaskQuery`(`isLive`: mcp 입구가 호출마다 작업 토큰이 살아 있는지 묻는다. `ranBy`: session이 러너의 Moda 세션을 받을 때 이 러너가 돌린 일 · 세션을 남기는 일인지와 맨 위 대화, S1c. `chatOfRun`: 작업 토큰의 일이 속한 맨 위 대화, session의 계획 · 본 구간 기록, C2). `OutputQuery`(`blobOf`: 결과물의 파일(이름 · 형식 · 크기 · 해시)). 기능 패키지에게는 platform의 `Leases`에 `TaskQuery.leasedWork`를 등록해 "이 러너가 지금 쥔 작업"(id · 종류 · 보인 입력 · 대상 · 지시 · 관리자가 쓴 지시 `TaskQuery.ownerText`)을 알려 준다 (`work.leased`, code-github · browser-tabs의 사이트 · 클릭). (vault의 작업 세션에 주던 `Leases.registerRecord` · `registerSettled`는 2026-12-09에 작업 세션과 함께 지웠다) 기능 패키지가 스스로 닫은 대상의 기다리는 결재 거두기는 platform `PluginApprovals`에 `ApprovalWithdraw`(거두기 `withdraw`)를 등록한다 (플러그인 API 0.21, 2026-11-30: 대상 종류 · id가 같은 공간의 기다리는 결재를 잠그고 `Approval.cancel`, 작업은 건드리지 않는다(0.37부터 `handedOver`로 넘겨준 작업은 끝낸다). 돌려보내기 `sendBack`(0.31, AI PR 검토)은 0.38(2026-12-16)에 PR 검토와 함께 지웠다

## 내보내는 이벤트
칸의 원본은 `task.events.json` (리팩토링 R3c): 여기는 뜻을 적고, 칸이 바뀌면 그 파일을 고친다. 목록에 없는 주제 · 칸은 내보낼 때 막힌다.

| 이벤트 | 내용 |
|---|---|
| `task.task.changed` | `taskId, status, title`, 실패면 `error`(앞 300자). 상태가 바뀔 때마다 |
| `task.external_tool.noted` | `toolId` 또는 `names`. 커넥터의 연결 확인 결과 · 사용 기록을 적음 (2026-11-15 MCP 1단계, 화면이 다시 읽는다) |
| `task.external_tool.plugged` · `plug_failed` | `toolId, name?, agentId?, approvalId, outcome`, 실패면 `error`. 제안한 외부 도구의 결재(`task.tool.plug`)를 실행한 결과 (2차 7단계, 받는 쪽은 `ApprovalResultHandler`) |
| `task.agent.changed` | `agentId, status` |
| `task.chat.said` | `chatId, title, kind, taskId, text`(앞 3500자). 관리자에게 돌아가는 말: 회차의 최종 답(`final`) · 덧붙인 말의 답(`reply`) · 회차 실패(`failed`) (2026-11-23). |
| `task.chat.changed` | `chatId, turns`. 대화를 열거나 메시지를 보낼 때마다 (화면이 다시 읽는다. 받는 모듈은 없다) |
| `task.chat.paused` | `chatId, taskId`. 대화를 잠깐 멈출 때 열린 일마다 (2026-12-24, 받는 쪽은 hub: 맡긴 스크립트를 멈춘다) |
| `task.flow.switched` | `flowId`. 새것이 오면 도는 스케줄(계기 `arrive`)의 켬이 바뀌거나 지워졌다 (2026-12-27, 받는 쪽은 hub: 그 앱에 `flow.set`을 보낸다) |
| `task.output.filed` | `projectId, projectName?, outputId, taskId, name, kind, mime, sizeBytes, blobHash`. `projectName`은 보관하지 않은 프로젝트의 이름(보관했으면 null): drive가 프로젝트 폴더를 먼저 갖출 때 쓴다(이벤트 순서가 바뀔 수 있다, 2026-12-13). 프로젝트에 묶인 대화 · 스케줄의 일이 결과물을 냈을 때(`OutputRepository.projectOf`), 대화를 프로젝트로 열 때 그 대화의 결과물 모두 (`Output.fileTo`, 화면 찍기 제외). drive가 받아 프로젝트 폴더에 비춘다 (F2, 2026-12-12) |
| `task.workspace.asked` | `chatId, title, workspaceId, hubId, source, from, branch, taskId, parentId, fetch, repo`(뒤의 둘은 이어받기 O5c: 원격에서 받아 시작). 새 대화나 나눈 일(O4a, taskId · parentId)이 사본에서 일하겠다고 할 때 (O2, 받는 쪽은 hub) |
| `task.workspace.gather` | `workspaceId, taskId, check`. 나눈 일의 사본을 세션의 사본에 합칠 때. check면 이미 합쳐졌는지만 본다 (O4a, 받는 쪽은 hub) |
| `task.workspace.close` | `workspaceId, taskId`. 고르지 않은 후보의 사본을 커밋하고 폴더를 치울 때 (O4b, 받는 쪽은 hub) |
| `task.workspace.check` | `batchId, parentId, workspaceIds`. 후보가 모두 끝났거나 다시 돌릴 때. 고르거나 그만두면 `workspaceIds`가 빈 채로: 돌던 테스트를 멈춘다 (O4c, 받는 쪽은 hub) |
| `task.project.changed` | `projectId, name, archived`. 프로젝트를 만들거나 고치거나 보관할 때 (화면이 다시 읽는다, 2026-12-03. drive가 받아 프로젝트 폴더를 갖춘다, F1 2026-12-12) |
| `task.project.map_requested` | `projectId, repoId, requestId, agentId, name`. 관리자가 프로젝트의 지도 만들기를 맡길 때 (받는 쪽은 code-github: 설계 에이전트의 코드 작업을 연다, 2026-12-03 P2) |
| `task.lesson.changed` | `lessonId, skill, status`. 스킬의 교훈을 만들거나 쓰는 줄로 올리거나 내리거나 되살릴 때 (화면이 다시 읽는다. 받는 모듈은 없다, 2026-12-03) |
| `task.approval.requested` · `granted` · `rejected` · `revision_requested` · `cancelled` | `approvalId, taskId, agentId, action, targetKind, targetId, targetVersion, decidedBy, note, chatId`(대화의 결재면 그 대화, 2차 2단계), `payload`(설정 바꾸기의 바뀔 값, 다른 결재는 null, 2026-11-15 C) |
| `task.api_connector.plugged` · `plug_failed` | `connectorId, approvalId, outcome`, 실패면 `error`. API 커넥터의 결재(`task.api.plug`)를 반영한 결과 (2026-11-24, 받는 쪽은 `ApprovalResultHandler`) |
| `task.api_connector.noted` | `connectorId`. API 커넥터의 OAuth 갱신이 실패해 로그인이 바뀜 (2026-11-29, 화면이 다시 읽는다. 받는 모듈은 없다) |
| `task.api_call.ran` | `callId, approvalId, outcome: continue`. 승인한 API 부르기를 한 번 보냈다: 기다리던 작업이 이어서 한다 (2026-11-24) |
| `task.setting.changed` | `approvalId, outcome`, 실패면 `error`. 승인한 에이전트 · 스케줄 설정 바꾸기를 적용한 결과 (받는 쪽은 `ApprovalResultHandler`. 다른 모듈의 설정은 `<모듈>.setting.changed`) |

`task.approval.granted`를 받은 모듈이 동작을 실행한다. 받는 모듈이 `CoreWorkers.expect`도 적는다 (능력이면 task가 적는다). 실행하는 모듈이 없는 동작은 승인해도 작업이 끝나지 않는다. 기능 패키지의 동작도 같다: `browser.site.publish`(대상 `browser_click`)는 `browser-tabs`가 받아 붙잡은 러너가 같은 버튼인지 보고 누른 뒤 결과를 남긴다. `browser.site.login`(대상 `browser_site`)은 "로그인했어요"(수정 요청)로 작업을 다시 대기열로 돌리는 결재라 승인은 실패로 끝난다 (패키지가 꺼져 있으면 끝나지 않으니 작업을 취소한다). 두 결재는 AI가 아니라 러너가 작업 토큰으로 올린다.
변경 신호(SSE)만 있고 이벤트가 아닌 것: `task.event.added` (실행 기록이 쌓임, id는 작업), `task.usage.changed` (구독 사용률이 옴, id는 도구).

## 알리는 것 (`TaskNotices`, 7단계)
`onModuleInit`에서 platform의 `NoticeCatalog`에 등록한다. 알림 글과 주소는 여기서 정하고, 어디로 · 언제 보낼지는 platform이 정한다.
- `task.approval.requested` 결재 요청 (즉시): 결재가 올라오면. Moda가 정하는 승인(`ModaApprove.silent`, 2026-12-07)은 알리지 않는다. 결재가 끝나면(승인 · 거절 · 고쳐 달라 · 취소) 그 알림은 읽음 (`approval:<결재>`). 대화의 결재(`chatId`)는 알리지 않고 결과 카드가 생길 때 한 번 ("결과를 골라 주세요", 대화로 가는 주소)
- `task.approval.moda_auto` Moda의 자동 승인 (즉시, 2026-12-14): `task.approval.granted`의 메모가 `ModaApprove.AUTO_NOTE`일 때. 주소는 승인 › Moda가 승인한 것
- `task.task.failed` 작업 실패 (즉시): `task.task.changed`의 `failed`에서. 본문은 이벤트의 `error`
- `task.chat.answered` 대화의 답 (즉시): 제목에 대화 이름만, 답의 글은 싣지 않는다 (잠금 화면, 2026-12-31). (메일로 받기는 2026-12-16에 email 플러그인과 함께 지웠다)
- `task.schedule.stopped` 자동화 멈춤 (즉시): 레시피의 일이 3번 잇달아 실패해 끈 때 `ScheduleService.checkHealth`가 같은 트랜잭션에서 `Notices.post`로
- `task.schedule.skipped` 스케줄 한도 (기록만): 이벤트 없이 `ScheduleService`가 같은 트랜잭션에서 `Notices.post`로 (스케줄마다 한 줄)
- `task.schedule.held` 보내기 직전에 멈춰 둠 (즉시): 앱이 `run_held`로 알린 때 `ScheduleRunService`가 같은 트랜잭션에서 `Notices.post`로. 누르는 것은 그 컴퓨터의 앱에서만 (docs/허브.md 8r장)

## 받는 이벤트
- `task.task.changed`(자기 이벤트): 끝난 하위 작업이면 형제가 모두 끝났는지 보고 위 작업을 깨운다 (`SubtaskSettledHandler`)
- `task.approval.*`(자기 이벤트): 결과 카드가 수정 요청 · 반려되면 대화의 도는 일을 멈추고 수정 요청이면 다음 회차 (`ChatCardHandler`)
- `task.task.changed` · `task.approval.requested`(자기 이벤트): 대화의 일이 가라앉았으면 다시 맡김 · 검수 · 검토 · 결과 카드 (`ChatResultHandler`, 2차 2단계)
- `task.task.changed`(자기 이벤트): 끝난 검토 작업의 판정을 `task.verdicts`에 (`VerdictHandler`), 실패한 레시피의 일이면 건강 검사 (`ScheduleFollowHandler`) (2026-11-20 평가가 남는 팀)
- `task.task.changed`(자기 이벤트): Moda가 일 종류마다 일을 끝낸 수가 쌓였으면 스킬 점검 일 (`SkillReviewHandler`, 2026-11-28, 2026-12-14부터 일 종류마다)
- `task.approval.requested`(자기 이벤트): 일 안의 승인(`ModaApprove`: `code.task.start` · `code.repo.create`(비공개 저장소 만들기, 9h) · `code.repo.create_public`(공개 저장소 만들기) · `code.repo.link`(이어 둔 저장소 바꾸기, 2026-12-10) · `task.decision`(confirm이 repeat_limit · direction) · `browser.site.origins` · `task.hook.tool` · `task.agent.raise_limit`(에이전트마다 한 달(UTC) 한 번) · `task.setting.change`(훅 설정을 조이기만 할 때, `HookTighten`, 2026-12-09))이면 서버가 대표의 이름으로 바로 승인한다 (`ModaApproveHandler` → `ApprovalService.decideForModa`, `agent_decided`, 메모 "Moda가 승인했어요", 2026-12-07). 결과 카드(`chat_id`)에 싣지 않는다. 한도 올리기는 Moda가 못 정할 수도 있어 카드 · 알림에 그대로 간다. 자동 모드(`agents.auto_approve`, Moda만, 2026-12-14)면 `task.tool.plug`(추천 MCP 주소) · `task.api.plug`(키 · OAuth 없는 읽기만)도 서비스가 다시 보고 정한다(메모 `ModaApprove.AUTO_NOTE`, 알림 `task.approval.moda_auto`). 지우기 · 보내기 · 결제 동작은 `ApprovalForbidden`이 요청부터 거절한다. 코드 일이 연 PR의 머지 승인(`code.pr.merge`)은 맡은 에이전트의 역할과 상관없이 올린다 (`Agent.assertMayRequest`)
- `task.approval.revision_requested`(자기 이벤트): 관리자의 수정 요청 메모가 쌓였으면 대표에게 피드백에서 배우기 일 (`LessonHandler`, 2026-11-20), 그 일이 따른 교훈의 해로움 (`SkillLessonHarmHandler`, 2026-12-03)
- `hub.workspace.changed`: 사본이 준비되거나 지워짐 → 대화의 `work_path` (`ChatCopyHandler`, O2). 나눈 일의 사본이면 그 일의 `payload.part`(준비 · 합친 결과)를 채우고 기다리던 부모를 깨운다 (`PartCopyHandler`, O4a, docs/허브.md 5s)
- `task.task.requested`: 어느 모듈이든 일을 요청한다. 내용 `requestId, kind, title, instruction?, payload?, targetKind?, targetId?, baseVersion?, agentId?, priority?, parentId?`. 같은 `requestId`는 작업 하나 (`TaskRequestedHandler`). `parentWaits`(2026-12-07, 플러그인 API 0.34)면 붙이면서 돌고 있던 위 작업을 기다리게 한다(`Task.waitForOpened`, 에이전트가 도구로 연 일: code-github의 `code_analyze`). `parentId`(2026-12-07, `TaskParent`)는 요청한 작업: 같은 공간의 끝나지 않은 작업이고 깊이 한도 안이면 그 아래에 연다(코드 작업 열기). 그 결재의 결과가 `continue`이고 아래에 열린 일이 있으면 위 작업은 대기열 대신 하위 작업을 기다린다(`continueAfterApproval`). 승인의 실행 결과는 `approvals.outcome`에 한 번만 적는다(`Approval.settle`, 코어 안에서 끝나는 승인은 승인할 때)
- 실행 결과: 내용에 `approvalId`와 `outcome`(`done` · `failed` · `continue`)을 실은 이벤트가 결과다. 실패면 `error`에 이유. `continue`는 승인한 것을 같은 작업이 이어서 한다는 뜻이라 결과를 기다리던 작업(running, 임대 없음)을 다시 대기열로 돌린다 (`Task.continueAfterApproval`, 플러그인 API 0.8, browser-tabs의 누르기 계획). 받는 주제는 `ApprovalResultHandler.TOPICS`(이벤트 목록에서 그 두 칸을 가진 주제 + 기능 패키지의 `plugin.*`)이고, 결과를 담는 주제를 새로 만들면 그 목록에도 더한다 (`approval-result.handler.test.ts`가 이벤트 목록과 맞춰 본다). 두 번 와도 같다

## 써도 되는 모듈
platform. 앱 · 커뮤니티를 묻던 platform `Lookups`(`app` · `task-rows` · `task-row-revisions`)는 2026-12-05 S9에 없앴다

## 지켜야 할 것
- 열린 상태(queued · running · waiting) · 끝난 상태(done · failed · cancelled)의 목록은 `TaskStates`(`task/task-states.policy.ts`)의 `OPEN` · `FINISHED` · `isOpen` · `isFinished`만 쓴다. SQL은 `status = ANY(${[...TaskStates.OPEN]}::text[])` (2026-12-09)
- 잠깐 멈추기(2026-12-09, `ChatPauseService`): 임대를 쥔 일은 `Task.hold` → waiting `paused`(러너가 조용히 멈춘다), 나머지 열린 일은 `ChatPauseRepository.heldTaskIds`로 `lockNext`가 건너뛴다. 이어서 하기는 `paused`만 대기열로. 요청 시간은 멈춘 동안에도 흐르고, 거두기(`ChatWithdraw.openWork`)가 열린 멈춤을 stopped로 닫는다. 한 컴퓨터의 데스크톱 작업(`chats.kind`)은 둘까지만 빌려준다(`heldDesktop`, 허브.md 5d-2)
- 대화의 끝나지 않은 일 거두기는 `ChatWithdraw.openWork` 한 곳이다 (관리자의 멈춤 · 휴지통은 카드까지, 요청 예산 · 검토 루프의 고치기는 카드를 남긴다, 2026-12-09). 새 거두기를 따로 쓰지 않는다
- 상태는 set으로 바꾸지 않는다. 메서드마다 어느 상태에서 올 수 있는지 적는다 (`Task.move(from, to)`): 상태 쌍만 보면 `lease()`가 결재 대기를 가로챌 수 있다
- `.view.ts`는 표 인터페이스(`task.tables.ts`)의 타입만 import한다 (`pnpm check`가 막는다). 웹이 `import type`으로 가져온다
- 주인의 일은 `actor.assertOwner()`로 묻는다. `assertCan(WRITE)`로 물으면 write 권한을 가진 기기가 결재할 수 있다
- 작업 토큰은 저장하지 않는다 (`AgentActor.seal`). `RUN_TOKEN_SECONDS`는 상한이고 실제 끝은 임대다: AI CLI는 받은 토큰을 바꿔 끼울 수 없어 임대가 늘어도 끊기면 안 되고, 끝은 호출마다 `TaskQuery.isLive`가 본다. 토큰은 실행 하나에 묶인다(2026-12-24): 같은 일을 다시 빌려주면 앞 실행의 토큰은 바로 죽는다
- 같은 러너가 같은 일을 다시 빌리기도 한다(승인이 바로 남 · 점유 시간이 끝남). 그래서 임대는 러너만이 아니라 실행 번호 `run_id`로도 견준다 (2026-12-24, `TaskRunRepository`): 앞 실행의 `report_progress`는 기록과 쓴 토큰만 받고 `over: true`로 답하고, `submit_result` · `release_job` · `begin_upload`는 422 `run_over`. `run_id`를 보내지 않는 옛 러너는 러너만 견준다
- 작업 토큰은 `/mcp`에서만 Actor가 된다 (`ActorGuard`, 기기 토큰도 같다). REST에서 쓰면 호출마다 하는 작업 확인을 건너뛴다
- 에이전트에게 `run`을 줄 수 없다. 러너만 일을 빌린다
- 에이전트를 러너에 묶지 않는다 (R7, 2026-12-16: `agents.runner_id` · `Agent.runsOn` · 일의 `agent.bound`를 지웠다). 에이전트 만들기 · 고치기에 `runnerId`를 보내면 400. 어느 일을 어느 러너가 빌리는지는 칸인지(`sandbox`) · 서버 브라우저(`server`) · 로그인(`LeasePolicy`) · 일할 컴퓨터(`tasks.runs_on`, M2: 앱 러너는 그 허브의 일만, 서버 러너는 비었거나 그 허브에 받는 앱 러너가 없는 일, `TaskRepository.onComputer`)만 가른다. 앱인데 아직 어느 컴퓨터인지 알리지 않았거나 앱이 아닌 팀원의 기기면 아무것도 빌려주지 않는다 (`JobService.placed`, 2026-12-24)
- 결재는 늘 주인에게 (검수 승인 · 대화로 앱 배포의 예외는 2026-12-05 S9에 앱과 함께 없앴다). 품질 · 비용 칸(검토 루프의 고치는 횟수)은 Moda가 승인 없이 바꾸고 알린다 (D1, 능력 효과 tune)
- 진행 보고는 version을 올리지 않는다 (`saveLease`). 보고가 잦아도 주인의 취소가 막히면 안 된다. 같은 request_id로 다시 보낸 보고도 그 일을 맡았던 러너만 (`assertWorkedBy`)
- 러너가 닿은 때(`RunnerRepository.seen`)도 version을 올리지 않는다: 러너가 자주 닿아도 주인의 켜기·끄기가 막히면 안 된다. `next_jobs` · `report_progress` · `ai_login` · `ai_signin`이 남긴다 (로그인하는 동안 러너는 `ai_signin`만 부른다). 일 받기를 끈 러너의 `next_jobs`는 빈 목록이다
- 잠그는 순서는 어디서나 작업 → 결재 → 외부 도구 → 에이전트. 작업끼리는 위 작업 → 아래 작업 (취소 전파). 위 작업을 깨우는 쪽은 위 작업만 잠근다
- 스케줄: 주기는 매일(시각 + 요일)과 N시간마다만. 시각 계산은 `SchedulePolicy` 한 곳 (크론 라이브러리를 넣지 않는다). 돌리기는 스케줄 → 작업 순서로 쓰고, 작업의 request_id(`schedule:<스케줄>:<시각>`)로 한 번만 만든다. 앞 작업(`schedule:<스케줄>:` 접두어, `hasOpenRequest`) · 대화의 마지막 회차가 끝나지 않았거나 담당이 일을 받을 수 없으면 5분씩 미룬다(`Schedule.postpone`, 원래 시각은 `late_from`, 1시간 넘게 늦으면 알림 `task.schedule.late` 한 번, 다음 차례가 먼저 오면 그 차례로 넘어간다, 2026-12-25). 대화가 아닌 곳으로 보내게 바뀌면 `chat_id`를 비운다 (받을 것을 바꿔도 대화는 그대로, O-4). 앞 레시피를 거슬러 올라가 자기가 나오면(`chainOf`) 고리라 422. 놓친 시각은 몰아서 돌리지 않는다. 담당이 없으면 자동 배정이라 지시가 있어야 한다 (`Schedule` 규칙)
- 하루 한도(`daily_max` 1~288): 스케줄의 시간대 기준 하루에 저절로 만든 작업 수. `run_day`는 글자("YYYY-MM-DD")다: date 칸은 드라이버가 Date로 바꿔 날 비교가 어긋난다. 건너뛴 차례는 세지 않고(`claimRun`은 만들 차례에만), 관리자의 "지금 한 번"은 세지 않고 막지도 않으며 앞 작업도 보지 않는다 (사람이 고른 것, 2026-11-20)
- 계기 `arrive` (2026-12-27, docs/허브.md 8p): `ArrivalTurns`가 platform `Arrivals`에 등록해 앱의 새것마다 회차 하나(`ChatPullFix.arrived`, pull `arrive`)를 넣는다. 그 회차의 작업 토큰은 `chat_read` · `note_progress` · `todo_offer`(카드 저장만)만 갖는다(`TaskKinds.ARRIVED_TOOLS`, 바깥에 닿거나 무엇을 시작하는 도구를 더하지 않는다: 남이 쓴 글을 읽고 저절로 도는 일이다). 웹에서는 켬 · 이름 · 지시 · 하루 한도만 고친다(`ScheduleRecipe.kept`). 켬이 바뀌거나 지우면 `task.flow.switched`
- 답장이 깨운 회차(pull `reply`, 2026-12-30)도 읽기만 한다: 토큰은 `TaskKinds.HEARD_TOOLS`뿐이고, 새것 · 답장이 시작한 회차에는 바깥 MCP를 싣지 않으며(`JobContextQuery`) 고치는 회차 · 나누기가 없다. 남이 쓴 글이 시작하는 회차를 더하면 `TaskKinds.outside`에 넣는다
- 직접 연 세션 이어서 하기(`chat/chat-fork.query.ts`, 2026-12-30, docs/허브.md 5p-7): 이어받은 대화의 첫 실행에만 `run.fork`로 세션의 번호를 준다(내 것 · 그 컴퓨터의 앱이 모은 것 · 마지막 회차까지 · 러너가 `forks`에 그 도구의 AI를 알림). Claude Code와 Codex는 서로의 파일을 열지 못해 그 대화는 끝까지 그 도구의 AI가 한다(`TaskEngine.seat`에 넘긴다). "마지막 회차"는 회차가 서버에 들어온 때로 본다: Codex의 회차는 답이 끝나야 들어온다. 터미널이 답하는 중이면 `waiting`이 빌려주지 않는다. 파일의 자리는 서버가 모른다. `TakeoverLinksView`의 `back`은 경로가 실리므로 그 대화의 사람에게만
- 도구를 좁힌 일(`AgentActor.narrowed`)은 같은 종류로만 나누고(`narrowed_split`) 서버가 이어 주는 MCP도 부르지 못한다
- 주기 (`SchedulePolicy`): 매일(시각 + 요일) · N시간마다(`every_hours` 1~24, 정각 중 시가 N으로 나누어떨어질 때) · N분마다(`every_minutes` 5~720, 시간대 기준 자정부터 N분 간격, 2026-11-20) · 한 번(`once`, `run_at`, 2026-11-27: 정한 시각에만, 켤 때 지난 시각이면 거절, `Schedule.fire`가 돈 뒤 끈다). 간격 규칙은 `SchedulePolicy.assertInterval`.
- 위임: `waiting`에는 늘 기다리는 것(`wait_reason`: approval · subtasks)이 있다 (DB CHECK). 결재 승인 · 고쳐 달라는 말은 결재를 기다리는 작업에만, 깨우기는 하위 작업을 기다리는 작업에만. 받는 쪽 · 종류 · 한도는 `Task`가 막고 LLM에게 맡기지 않는다
- 한도 올리기 결재는 서버만 올린다. 승인은 같은 트랜잭션에서 한도를 두 배로 하고 에이전트를 다시 움직인다
- 쉬기(`Agent.holds`)는 저장하지 않고 그때마다 계산한다. 5시간 토큰이나 구독 사용률에 닿으면 새 일만 안 빌려주고, 달리는 작업은 끝까지 간다. 결재도 `paused`도 없다: `report_progress`가 `paused: true`를 돌려주면 러너가 작업을 돌려주므로 쉬기에는 쓰지 않는다
- 작업 종류는 한 파일 `task-kinds.json`에 적는다 (리팩토링 R3a): 종류마다 필요한 권한(`scopes`) · 스킬(`skill`) · 위임(`delegable`) · 칸(`sandboxed`) · 에이전트 없음(`agentless`). `Task`의 `SCOPES` · `SKILLS` · `DELEGABLE` · `SANDBOXED` · `AGENTLESS`는 이 파일에서 만든다(`TaskKinds`). `task-kinds.test`가 권한 이름(agents.scopes의 값 목록) · 스킬 폴더를, 러너의 `job.test`가 러너가 아는 종류(`Job.KINDS`)가 다 있는지 본다. 종류를 더하면 이 파일 한 줄 + 그 일을 하는 러너 단계 · 스킬
- 대표가 맡는 일 종류 장치 (Moida 3 S3에 검색 글 일로 처음 썼다. 검색의 일 `search_write` · `search_judge` · `search_tune` · `search_collect`와 그 스킬은 2026-12-06 뉴스레터와 함께 지웠다): `task-kinds.json`의 `agent: lead`(담당을 비워도 대표 Moda가 맡는다, `TaskKinds.forLead`) · `reads`(payload의 그 칸을 작업 토큰의 읽기 허락에, `TaskKinds.readsOf`) · `billing: api_key` 장치는 남는다. 도구를 정한 일은 대표의 일이어도 `next_jobs`의 `agent.lead`가 false다(`TaskKinds.jobAgent`: lead 단락 · 위임 없음). 엔진의 API 키 로그인 목록은 `AiLoginRepository.apiKeyTools`
- 역할 에이전트는 없다 (2026-12-14): 에이전트는 Moda 하나이고 `task-kinds.json`의 일은 모두 Moda가 맡는다. 서버를 켤 때 `LeadOnly.ensure`가 옛 역할 에이전트(`agents.preset`)를 휴지통으로 옮기고 열린 일 · 스케줄을 Moda에게 넘긴다. `split`(옛 `delegate_task`)에서 `to_agent_id`를 빼면 Moda 자신(`DelegationPolicy.assign`), 나눈 일은 다시 나누지 않는다(코드 일은 경로를 좁혀서). `role`을 보내면 400. 관리자가 만든 에이전트는 `to_agent_id`로
- 작업 토큰의 도구 목록 (2026-11-24, 스토어 3-3): `task-kinds.json`의 `tools`가 있는 종류는 작업 토큰(`AgentActor`의 `tools`, `Task.actorFor` → `TaskKinds.toolsOf`)이 그 MCP 도구만 보고 부른다 (`Actor.mayUseTool`, MCP 입구 `McpEndpoint`가 목록 · 부르기에서 거른다. 권한 · 읽기 허락과 함께 본다). 지금은 `code` 하나다 (2026-12-25: 저장소의 글에 속아도 다른 대화 · 세션 · 파일이 나가지 않게. 새 도구를 코드 일에도 열려면 목록에 더한다. 나누기를 할 수 있는지는 `TaskKinds.maySplit`. 앞의 것: 커뮤니티 신고 검토는 2026-12-05, 검색의 일은 2026-12-06, 작업장의 `room_review` · `room_retro`는 2026-12-16에 없앴다)
- 종류에 꼭 있어야 하는 플러그인은 `task-kinds.json`의 `plugin`(이름 · 러너가 일을 시작하며 부르는 도구)이다 (2026-11-21, `browse` → `browser-tabs`의 `browser_job`). 그 도구가 동작 중인 기능 패키지의 도구(`PluginRegistry.packageTools`)에 없으면 `TaskService`가 만들기(`open`)와 위임(`delegate`)에서 `RuleViolation`("browse 일은 browser-tabs 플러그인이 동작해야 해요")으로 거절한다 (`TaskKinds.assertReady`). 러너가 빌려 가 "browser_job 도구가 없어요"로 실패하던 것을 맡기는 쪽이 까닭과 함께 바로 받는다. 그 전에 쌓인 일은 러너가 실패하며 "설정 › 플러그인에서 browser-tabs를 켜 주세요"를 덧붙인다
- 일의 종류마다 필요한 권한은 `task-kinds.json`의 `scopes`다 (`browse` → `browse`, `code` → `code`, 스킬은 `Task.SKILLS`: `browse` → `moida-browse`). 모든 에이전트가 모든 권한을 가져(2026-11-21) 권한끼리 함께 두지 못하던 규칙(브라우저 · 코드와 비공개 읽기 · 초안)과 비공개를 읽은 대화의 브라우저 위임 금지는 없앴다. `browse`도 위임된다 (2차 3단계, `DELEGABLE`): 대상 `browser_site`면 사이트 일. browse는 대상이 꼭 있어야 한다 (`task-kinds.json`의 `target: "required"`, 만들기 · 맡기기에서 `TaskKinds.assertTarget`, 맡기기는 이 화면 참조로 대상을 채운 뒤에 본다, 2026-12-06 B4). 받는 쪽 · 종류 · 권한의 판단은 `DelegationPolicy` 한 곳이다. `lockNext`가 SQL에서 거르므로 빌렸다가 돌려주지 않고, 맡을 에이전트가 없는 일은 대기열에 남아 뒤의 일을 막지 않는다
- 코드 작업(`code` → 권한 `code`, docs/코드작업.md)은 셸이 있는 코드 러너 칸에서만 돈다 (`Task.SANDBOXED`). 칸인지는 러너가 알리는 값이 아니라 기기의 권한 `sandbox`로 정한다 (`Actor.inSandbox`: 내 컴퓨터 러너가 칸이라고 말해도 받지 못하게). 칸은 `SANDBOXED`만, 다른 러너는 `SANDBOXED`가 아닌 일만 받는다 (`lockNext`). 스킬은 `moida-code`. 위임(`DELEGABLE`에 `code`)은 code 작업에서만: 하위 작업은 위 작업의 저장소 · 명령을 물려받고 `paths`만 위 작업의 경로 안으로 좁힌다. 형제(아직 안 끝난 것 포함)끼리 경로가 겹치면 거절 (`CodeScope`)
- 만들기 작업(`make`)은 2026-12-16에 없앴다 (만들기는 Moda의 general · code 일로). 하위 작업이 끝나 깨어난 위 작업에는 그 작업의 결과물(`OutputQuery.madeBy`)이 `subtask_results[].outputs`로 실린다. 재료를 넘기려면 Moda가 대화의 참조를 `refs`로 고른다(`TaskRefs.handOn`). 러너는 그 작업이 쥔 재료만 `begin_download`로 받는다(`TaskQuery.heldMaterial`).
- 코드 작업의 겹침(`CodeScope.overlaps`: 같은 저장소, 경로 접두어): 칸이 일을 빌릴 때 공간을 advisory 잠금(`lockCodeLeasing`)하고, 저장소를 쥔 code 작업(도는 중 · PR 결재를 기다림, `Task.holdsCode`. 하위 작업을 기다리는 위 작업은 아님)과 겹치는 일은 건너뛴다. 이어서 고치는 일(`payload.code.continue`, `CodeScope.continues`)은 앞 작업과만은 겹쳐도 빌린다 (2026-12-10, docs/코드작업.md 9j). 건너뛸 수 있어 후보를 넉넉히 잠근다 (`CODE_LOOKAHEAD`)
- 쉬는지는 작업을 잠그기 전에 따지고 `lockNext`에서 건너뛴다. 빌렸다가 돌려주지 않는다. 일을 빌릴 때와 `UsageQuery`는 같은 `AgentRepository.usage`를 읽는다
- 초기화 시각이 지난 `plan_usage`는 없는 것과 같다 (`PlanUsage.validAt`). 쉬는 데 쓰지 않고 화면에는 확인 전으로 보인다
- `plan_usage`의 도구는 러너의 입력이 아니라 작업의 에이전트로 정한다. 저장은 에이전트 잠금 뒤에, 늘 같은 창 순서로 (서로 막지 않게). 진행 보고처럼 `task.tasks.version`을 올리지 않는다

- AI 토큰은 REST로 돌려주지 않고 로그에 남기지 않는다. 나가는 길은 `ai_login` 하나고, `run` 권한과 함께 기기인지도 본다 (`AiLoginQuery.token`)
- 웹 로그인(`ai_signin`)도 에이전트·작업 토큰 없이 빌려 주고(`Task.AGENTLESS`), 도구마다 하나다. 러너가 다시 빌리면 단계가 처음(`starting`)으로 돌아간다. 주인이 붙여 넣은 코드는 용도 `ai-signin-code`로 `SecretBox.pack`(10분)해 작업에 두고, 끝날 때까지 물을 때마다 준다 (응답을 잃어도 러너가 다시 받는다). pack은 작업 토큰(`agent-run`)과 열쇠가 같아서 용도가 다르면 풀리지 않게 한다 (`SecretBox`가 용도를 필수로 받는다). 작업 상세에는 암호문도 내보내지 않는다(`Task.shownPayload`). 시작은 공간·도구마다 advisory 잠금(`lockSigninSlot`): 아직 로그인 줄이 없을 수 있어 행을 잠글 수 없다. 러너가 알리는 주소·코드·자격은 믿지 않는 입력이라 `EngineLogin`(엔진 목록의 모양)으로 거르고, 그 작업의 임대를 쥔 러너만 부를 수 있다. 자격을 받으면 같은 트랜잭션에서 로그인을 저장하고 작업을 끝낸다 (작업 → 로그인). `submit_result`의 done은 거절한다. 끝나거나(완료·실패·취소) 대기열로 돌아가면(돌려줌·임대 끝) payload에는 도구만 남긴다. 자격을 넘긴 러너가 다시 보내면 같은 답을 준다(`signinDoneBy`). 로그인하는 동안 러너는 `ai_signin`만 부르므로 여기서도 닿은 때를 남긴다. 주소·코드·자격은 실행 기록에 쓰지 않는다
- 러너는 `next_jobs`로 할 수 있는 것(`tools` · `signin_tools` · `own_logins` · `browser`)을 알리고, 서버가 쓸 수 있는 로그인과 합쳐 그 일만 빌려 준다 (`LeasePolicy`, 에이전트 일은 `ready`를 도구로 거르고 연결 확인 · 웹 로그인은 `lockNext`가 payload의 도구로, 브라우저 작업은 `browser`로 거른다). 브라우저 작업(browse)은 러너의 `browser`를 믿지 않고 기기 권한 `server`(서버 러너만)와 함께 본다 (`JobService.serverBrowser` · `Actor.onServer`, 2026-12-12: 내 컴퓨터 러너가 서버 브라우저의 쿠키 · 화면 일을 빌려 가지 못하게). 갱신 토큰이 바뀌는 도구(엔진 목록의 `login.rotating`: codex)는 로그인 하나로 한 번에 하나만 (`canStart` · `busyOf`: 서버의 로그인은 공간에서, 러너의 자기 로그인은 그 러너에서. 한 번의 호출 안에서도). 앱의 컴퓨터에 Moda에 정한 AI가 없으면 거기 로그인된 AI로 맡기고 payload의 `runtime.here`에만 적는다 (`LeasePolicy.seat` · `TaskEngine.seat`, 2026-12-26, docs/팀.md 5장)
- `ai_login_refresh`: 바뀌는 자격의 도구만, 그 일을 돌린 러너만(일이 대기열로 돌아간 뒤에도 받는다: 버리면 다음 일의 로그인이 끊긴다, 2026-12-24), 그 러너가 그 일에 쓴 적이 있는 도구만(`TaskRunRepository.usedTool`), 받은 판일 때만 (`assertVersion`). 만료와 연결 확인 결과는 두고 자격만 바꾼다(`AiLogin.refresh`). 잠그는 순서는 작업 → 로그인
- Codex의 자격(`auth.json`)은 갱신 토큰이라 만료가 없다 (`expires_at` null)
- 연결 확인(`ai_test`)은 에이전트도 작업 토큰도 없다. 일을 받을 에이전트가 없어도 빌려 주고, 기다리는 확인은 도구마다 하나다. 결과는 작업이 끝날 때 같은 트랜잭션에서 로그인에 적는다 (잠그는 순서는 작업 → 로그인). 작업에 적힌 로그인의 판이 다르면 옛 토큰의 결과라 버린다

- 스킬 판 · 에이전트 설정 판 · 실행 기록은 추가만 한다. 스킬 되돌리기는 `active_revision`만 옮기고, 실행 기록은 비어 있는 `model` · `cli_session` · `resumed` · `work_from` · `work_to`(작업 폴더의 처음 · 끝 커밋, docs/허브.md 5w)를 러너의 보고로 한 번씩 채우는 것 말고 바꾸지 않는다 (DB 트리거, `TaskRunRepository.note` · `left`). 지시문 글은 실행 기록에 남기지 않는다
- 세션 키 · CLI 세션 재개 (기획서 결정 2026-11-17, `task/run-lineage.policy.ts`): 일을 빌려 줄 때 실행 기록에 세션 키(`lineage`)를 적는다. 대화의 일(회차 · 덧붙인 말의 답 · 검토 · 다시 맡김, `payload.chat.chatId`)은 `chat:<대화>:<에이전트>`, 나머지(하위 작업 포함)는 `task:<작업>`. 에이전트 없는 일은 null이다. 서버의 작업 세션 기록(`recorded`, `run_memos` · `save_run_record`)은 2026-12-09에 지웠고 세션 키는 러너의 재개에만 쓴다. 같은 키의 바로 앞 실행이 같은 러너 · 같은 에이전트 · 같은 설정 판이고 CLI 세션 id를 남겼으면 `next_jobs`의 `run.resume`에 싣는다. 브라우저 · 샌드박스 일은 `run.keep: false`라 재개하지 않는다 (개인정보 규칙 ③, 일마다 지우는 칸). 러너는 세션 파일이 있고 앞 실행이 잘 끝났을 때만 실제로 재개한다
- 작업 점유 시간(lease)은 2분이다 (`Task.LEASE_MS`, 2026-11-17): 러너가 3초마다 `report_progress`로 늘리고, 사라진 러너의 일은 2분 안에 다른 러너가 이어 받는다. 웹 로그인처럼 `report_progress`를 부르지 않는 일은 그 일의 도구(`ai_signin`)가 부를 때마다 늘린다 (`acceptReport`)
- 콘솔에서 고치는 스킬은 러너 스킬(`moida-where: runner`)만. 파일 규칙(경로 · 크기 · 앞부분)은 `SkillFiles`가 막고, 러너도 받은 묶음을 다시 거른다(`apps/runner`의 `SkillPackage`)


- 결과물은 AI가 직접 올리지 않는다: 러너가 일이 끝난 뒤(done) 정해진 폴더의 파일만 올린다. 표는 임대를 쥔 이번 실행만 받고(`TaskQuery.heldRun`), 그 실행 · 이름 · 크기 · sha256에 묶여 10분이다. 본문은 표로만 받는다: AI 토큰은 /mcp에서만 통하고 JSON 한도(512KB)로는 파일을 못 받는다
- 결과물 받기: 트랜잭션 밖에서 파일을 흘려 저장(`BlobStore.saveStream`, 크기 · 해시가 표와 다르면 아무것도 남기지 않음) → 짧은 트랜잭션에서 공간 잠금(`lockSpace`) 뒤 한도(실행 200개 · 1GB, 공간 `MOIDA_OUTPUTS_MAX_GB`, 디스크 여유 `MOIDA_DISK_RESERVE_GB`)를 다시 세고 줄 하나. 같은 실행 · 같은 이름은 한 줄(내용이 다르면 409)
- 결과물 내려받기는 늘 attachment + sandbox CSP. 미리 보기(inline)는 앞부분으로 알아본 그림 · PDF · 영상만: 이름으로 정한 형식(HTML · SVG · 글자)은 우리 주소에서 열지 않는다 HTML(이름이 `.html`)만 예외로 `view=1`일 때 격리해서 연다 (`OutputFile.VIEW_CSP`: AI가 만든 페이지와 같은 sandbox, `allow-same-origin` 없음 → 다른 출처라 로그인 쿠키 · API에 닿지 못한다). 발표 · 표 · 문서를 HTML로 내므로 (moida-make, 2026-11-14)
- 결과물이 가리키는 파일은 `BlobStore.registerUse`로 등록해 둔다 (`OutputQuery.usedBlobs`). 휴지통(30일)을 지나 줄을 지우면 파일은 아무도 쓰지 않을 때 platform이 지운다

## 하지 말 것
- vault · account · drive import. 결재 뒤 실행은 이벤트로 잇는다
- 결재 없이 발행·전송·삭제를 실행하기. 이 모듈은 실행하지 않는다
- 러너의 일을 여기서 하기 (서버 본체에는 AI가 없다)
- 프로젝트 저장소 창구 (2026-12-07, docs/코드작업.md 9h): `TaskProjects`가 platform `ProjectRepos`에 `ProjectRepoLink`(`here`: 작업 토큰의 일이 가리키는 프로젝트 `ProjectQuery.hereOf`, `link`: 부르는 쪽 트랜잭션에서 `Project.linkRepo` → 비었으면 잇고 · 같으면 그대로 · 다르면 replace일 때만, 이으면 기록 알림 `task.project.repo_linked`)를 등록한다. code-github의 `repo_link` · `repo_create`가 부른다. `open`은 `ProjectStart.forRepo`: 그 저장소의 프로젝트가 있으면 그것, 없으면 하나 만든다 (앱이 가져온 저장소, docs/허브.md 5d-7)
