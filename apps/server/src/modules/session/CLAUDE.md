# session 모듈

## 하는 일
기기가 올린 Claude Code · Codex 세션 파일의 원본과 정리본 (S1b, 2026-12-16, [docs/세션.md](../../../../../docs/세션.md)).
원본은 바이트 자리로 이어 붙이기만 하고, 정리본은 서버가 원본에서 만든다 (파서 `@moida/transcript`, CLI와 같은 것).
러너가 넣는 Moda 세션과 당겨 읽기 도구는 S1c(2026-12-16), 규칙 카드 · 이어 읽기는 S1d(같은 날, AI 요약은 만들지 않는다), CLI 옮기기 `moida session push` · Codex 제목은 S1e, 주인의 화면 API · 백업 zip · 원본 다시 잠그기는 S1f.

## 소유 데이터
스키마 `session`: sessions, raw_chunks(추가만, 서버 키 교체의 `blob_hash`만 바꿀 수 있다), lines(원본에서 다시 만드는 사본), unknowns, turns · turn_targets(회차 · 대상, C1: 줄에서 다시 만드는 사본, 백업 zip에 없음), plans · uses(계획 · 본 구간, C2: 추가만, 백업 zip에 없음), plan_marks(계획 칩 고치기, C4a: 추가만, 백업 zip에 없음), share_marks(붙인 세션 고치기, F3: 추가만, 백업 zip에 withhold · undo만), rules · rule_proofs · rule_reads(되풀이된 지적), notes · note_reads · left_reads(결론과 끝난 일: 글과 근거는 고치지 않는다). `turns.terms`(회차 사람 말의 낱말, C3a, `PARSE_REV` 3)

## 데이터 묶음
- 받기 (`push/`): `Session`(엔티티, 파일 하나 = 세션 하나) · `SessionPushService` · MCP `session_push`(`Actor.SESSIONS` 기기, 또는 `Actor.RUN` 러너 + `task_id`).
  - 주인 (O5a 2026-12-23, docs/팀.md): `sessions.owner_id`는 올린 기기의 주인. 읽기 · 찾기 · 계획은 팀 전체의 세션을 본다 (거르지 않는다). 폴더별 셈 `GET api/sessions/folders`는 첫 초대의 확인용으로 관리자만
  - 러너의 Moda 세션(S1c): `task_id`가 있으면 task의 `TaskQuery.ranBy`가 이 러너가 돌린 일 · 세션을 남기는 일인지 보고 맨 위 대화를 알려 준다. `Session.madeBy`가 origin(device · moda)이 섞이지 않게 막고 `task_id` · `chat_id`(처음 한 번)를 적는다
  - 원본 조각은 트랜잭션 밖에서 gzip → `SecretBox.sealBytes` → `BlobStore.save` (`SessionRaw`). 서버 키를 바꾸면 `MOIDA_SECRET_KEY_OLD`가 있는 동안 열리고, `pnpm secret:rotate`가 다시 잠근다 (아래)
  - 트랜잭션 안에서 세션 줄을 잠그고(`SessionRepository.lockFile`) 자리를 본다: 이어짐 · 겹침(`duplicate`) · 409 `session_gap`(`expected`)
  - 읽기는 `SessionParsePolicy` 한 곳: 앞 조각의 `parse_state`(파서 상태 + 끊긴 마지막 줄의 꼬리)에서 이어 읽는다. `finish`는 부르지 않는다
  - 정리본 줄의 글과 제목은 `SensitivePolicy`로 비밀값을 지운 뒤 넣는다. 같은 `source_ref`는 한 번만
  - 바깥 제목(S1e): `title`은 `Session.name`이 `given_title`에 둔다(파서가 건드리지 않아 다시 파싱해도 남는다). `data`가 비면 원본 자리는 그대로 제목만 (조각 저장 없음)
  - 회차(C1, 2026-12-21): `SessionTurnPolicy.next`가 열린 마지막 회차(`openTurn`, 대상까지)에 새 줄을 이어 `TurnSplitter`로 나누고, `saveTurns`가 `(session_id, n)`마다 덮어쓰며 그 회차의 대상을 통째로 바꾼다. 다시 파싱은 처음부터 (`clearParsed`가 회차도 지운다)
  - 부모(하위 에이전트 · 포크)는 같은 기기 · 도구에서 `source_id`로 찾고, 부모가 늦게 오면 `adoptChildren`이 잇는다
- 당겨 읽기 (`read/`, S1c): `SessionReadQuery`(`find` · `outline` · `read`) · MCP `session_find` · `session_outline` · `session_read`(작업 토큰 `Actor.AGENT`, 또는 `Actor.MEMORY` 기기(B1, 2026-12-20: 사람의 AI 도구. 자기 공간, `spaceOf`). `chat_read`는 작업 토큰만). `lines`만 읽는다. 찾기의 LIKE는 `\ % _`를 이스케이프한다
  - 제목은 `coalesce(given_title, title)`, 찾기의 LIKE도 둘 다 (S1e)
  - 주인의 화면 API (S1f, `session-read.api.ts`): `GET api/sessions`(30개씩, 기기 거르기, 커서 `SessionFindInput.cursorAfter`) · `:id` · `:id/lines`, 도구와 같은 Query. 공간은 `SessionReadQuery.spaceOf`(작업 토큰 또는 주인, 방문자 · 기기 403)
  - 회차 · 대상(C1, `SessionTurnQuery`): `turnsOf`가 outline의 `turns`(200개, 대상 위 30개로 판정 `TurnState`), `match`가 `session_find`의 `target`(`SessionTarget`: file은 뒤 경로 일치), `trail`이 MCP `session_trail` · `GET api/sessions/trail`(Nest 순서 때문에 `:id` 앞). 판정은 읽을 때만 셈하고 표에 두지 않는다. 권한은 `session_find`와 같다
  - 규칙 카드(S1d): `cardOf`가 첫 · 마지막 사람 말, 마지막 compact 요약의 앞, 바꾼 파일, `resumeSeq`(마지막 compact 요약 줄)를 줄에서 바로 뽑는다(색인 `lines_marks`). `session_read`의 `from: "resume"`은 그 자리부터
- 계획 · 관계 (`plan/`, C2 2026-12-21): `SessionPlanQuery.plan`이 대상(`turn_targets`) · 낱말(줄 LIKE) · 기간으로 후보 400개를 모아 `PlanScore`(`@moida/transcript`)로 위 20개 · 세션마다 3개를 고르고 묶음 글(`SessionPlanView.text`)을 만든다. MCP `session_plan` · `session_related`, API `GET api/sessions/uses`(`SessionPlanController`를 `SessionReadController` 앞에 둔다: `uses`가 `:id`에 잡히지 않게). 권한은 `session_find`와 같다
  - 기록: 작업 토큰(`AgentActor`)일 때만 `SessionPlanService`가 짧은 트랜잭션에서 `session.plans` · `uses`(via prompt)를 넣는다. 대화는 task의 `TaskQuery.chatOfRun`. `session_read`도 같은 서비스를 거쳐 읽은 구간을 `uses`(via read)로 남긴다. 주인의 화면 읽기는 남기지 않는다
  - 간선(C3a, `SessionEdgeQuery`): `bySession`이 부모·자식 · 같은 대화 · 함께 읽힘(대화마다 2) · 드문 대상 공유(df ≤ 50, 무게 × IDF) · 비슷한 질문(`turns.terms`의 드문 낱말 둘 이상, `PlanSpread.rareWord`)을 세션 사이로, `around`가 씨앗 회차에서 나가는 간선과 나중에 고침(같은 드문 file · repo · PR을 더 늦게 쓴 회차)을 준다. 무게 · 퍼짐 식은 `PlanSpread`(`@moida/transcript`). 표에 두지 않고 읽을 때 셈한다
  - 넓히기(`SessionPlanQuery.widen`): 위 60개 씨앗에서 한 걸음 퍼져 닿은 회차를 더하고(`via` spread · `link`), 나중에 고친 회차가 있는 씨앗은 −2와 `stale_by`
  - 묶기(C3b, `SessionPackQuery.pack`): `PlanPack`(`@moida/transcript`)이 칸(now · decided · similar · ref)과 단계(full · raw · summary · card)를 정해 `for`(chat · code · browser) · `budget`의 글자 예산 안에 묶음 글을 만든다. 원문 발췌는 위 8회차의 줄(사람 말 · 마지막 답 · `files_changed`)에서. 묶음에 든 회차(level 있음)만 `uses`(via prompt)로 남긴다(`SessionPlan.promptUses`)
  - 배우기(C3c): `SessionLearnQuery`가 같은 `for`의 최근 계획(`plans.signals.pack.for`) · 그 뒤 같은 일의 `uses`(via read)로 칸마다 읽힌 비율을 세어 `PlanLearn.shares`로 몫을 고친다(`sharesOf`, 성적 `GET api/sessions/plan-stats` 주인만). `SessionLexiconQuery`가 `turns.terms` × `turn_targets`의 lift로 말 → 대상 사전(`expand`, 무게 0.5 · 까닭 `사전:`). 둘 다 표에 두지 않는다. df는 `SessionEdgeQuery.dfOf`
  - 고치기(C4a, `mark/`): `SessionMarkService.mark`가 주인의 빼기 · 늘 넣기 · 되돌리기를 `plan_marks`에 넣는다(그 대화의 계획 · 읽기에 나온 세션만, `assertMarkable`). API `POST api/sessions/plan-marks`(`SessionMarkController`, `uses`의 `marks`). `SessionMarkQuery.steerOf`가 입력의 `pins`(사람이 @로 넣은 세션, 러너가 넘김)와 대화의 표시를 합쳐 계획에 건다: 빼기는 점수 뒤에 거르고 핀은 `pinTurns`로 회차를 정해 `via: "pin"`으로 맨 위. 배우기 · 사전은 `SessionMarkQuery.drops`로 뺀 것을 센다. 후보 찾기는 `SessionHitQuery`
  - 고르기(C5a): `SessionCardsQuery.cards`가 세션 카드 · 회차 카드 글과 번호표를 준다(MCP `session_cards`, 글은 `PlanCards` 한 곳, 서버에 AI 없음). `before`(Q1)는 앞 대화의 드문 낱말을 ★로 더 찾을 때만 쓰고 저장하지 않는다. `session_plan`의 `reading`은 기록 · 화면용이고 고르기에 쓰지 않는다. 모델은 러너(`SessionChooser`)나 사람의 AI 도구다. 고른 회차는 `session_plan`의 `chosen`으로 와서 `SessionChooseQuery.plan`이 점수 없이 묶는다(`via: "choose"`, 핀 · 빼기는 그대로, 없는 회차는 거름, 빈 목록도 기록). 고르는 방법은 `pref/`의 `plan_prefs`(추가만, 기본 model), 성적의 `methods`는 `plans.signals.by`로 나눈다. 칸 몫은 점수로 고른 계획에서만 배운다
  - 예산(C4b, `budget/`): 빠른 모델이 고른 계획은 `SessionPackQuery.fill`(`PlanPack.fill`)이 칸 몫 없이 모두 한 줄씩 넣고 중요한 칸부터 단계를 올린다(`pack.shares` null, 단계 `full`은 마지막 답 1,200자). 글자 예산은 넘긴 `budget` → `plan_budgets`의 마지막 줄 → `PlanPack.BUDGET` 차례(`SessionBudgetQuery.nowOf`). 바꾸기는 주인만(`POST api/sessions/plan-budgets`, `PlanPack.STEPS`의 값만), 모자람 셈과 올리기 제안은 성적의 `budget`(`SessionBudgetQuery.statsOf`)
  - 사람의 도구에 붙이기(F1, docs/세션.md 11장): 앱이 `client_session`(`ClientSession`, "<도구>:<세션 id>")을 넘기면 카드에서 그 세션을 빼고 짧은 승인은 거르며, 기기가 부른 `session_plan`도 `plans`(`device_id` · `client_session`, `task_id` 없음) · `uses`에 남긴다. 성적 · 배우기(`SessionLearnQuery`)는 `task_id`가 있는 계획만 센다. 스스로 찾기(F2)는 앱이 `client_session` 없이 `session_cards`(`budget`) · `session_plan` · `session_read` · `session_trail`을 불러 기록하지 않는다
  - 붙인 것 보기 · 빼기(F3, `share/`): 기기가 자기가 붙인 계획을 보고(`session_shared`) 고친다(`session_share_mark`: misfit · withhold). 되돌리기는 주인만(`POST api/sessions/share-undo`). `SessionShareQuery.hiddenFrom`이 기기에 숨길 세션(막은 것과 하위 세션)을 준다. Moda · 주인이면 빈 목록
  - 이어받기(O5c 2026-12-23, docs/팀.md 8장): platform `PastSessions`에 `SessionPastQuery`를 등록해 task가 직접 쓴 세션의 회차를 읽는다(Moda의 세션 · 하위 에이전트는 422 `not_takeable`). 이어받은 원본은 `SessionTakenQuery`가 그 대화의 계획 · 카드에서 감춘다(정한 회차 뒤가 섞이지 않게)
  - 관계(`SessionLinkQuery.relatedOf`): 같은 간선의 세션 쪽 합. 까닭 `parent` · `chat` · `read` · 대상 열쇠 · `ask:…`. `session_outline`의 `related`(위 5개)
- 다시 파싱 (`SessionReparseService`): 시작할 때 `parse_rev < SessionParsePolicy.REV`인 세션을 원본에서 다시 만든다. 원본 열기는 트랜잭션 밖, 갈아 끼우기는 잠근 뒤 `raw_bytes`가 그대로일 때만
- 백업 zip (`archive/`, S1f): `SessionArchiveQuery`가 `session/sessions.json`(`space_id` · `parse_state` 빼고)과 `session/raw/<id>.jsonl`(조각을 차례로 열어 잠그지 않은 바이트, 크기 `raw_bytes`)을 낸다. `SessionRestore`(`ArchiveTableSet`)는 원본 길이를 보고 256KB 조각으로 다시 잠가 넣고 세션은 `parse_rev 0` · 줄 0: 정리본은 다음 시작의 다시 파싱이 만든다
- 원본 다시 잠그기 (`SessionResealService.resealRaw`, S1f): `SecretRotation`의 `session.raw_chunks`. 조각마다 트랜잭션 밖에서 `SecretBox.resealBytes` → 새 파일 저장 → 짧은 트랜잭션에서 `blob_hash`만 바꾼다(`rekeyChunk`, 앞 해시가 그대로일 때만). 트리거 `raw_chunks_guard`가 그 UPDATE만 받는다
- 파일 청소: `session.raw_chunks.blob_hash`를 `BlobStore.registerUse`에 등록 (`SessionQuery.usedBlobs`)

- 세션의 결론 (`note/`, 2026-12-30, docs/세션.md 13장): 서버 러너가 `session_note_take` · `session_note_answer`로 읽는다. 근거는 `SessionNotePolicy`(짧은 승인이면 앞의 제안까지, 근거에 없는 수 · 커밋 번호 · 없어진 것은 버림), 카드와 묶음에 붙이는 것은 `SessionNoteQuery.of`. 화면은 `GET api/sessions/:id/notes` · `PATCH api/session-notes/:id`. 읽은 자리의 규칙은 `learn/`을 `rule/`과 함께 쓴다
- 다른 세션에서 끝난 일 (`left/`, 2027-01-01, docs/세션.md 13c장): 서버 러너가 `session_left_take` · `session_left_answer`로 묻는다. 견줄 것은 낱말로 고르고(`SessionLeftAskPolicy`), 옮겨 적은 말이 그 회차에 있을 때만 끈다(`SessionLeftPolicy`). 사람이 다시 켠 줄(`kept_at`)은 AI가 끄지 못한다

## 내보내는 이벤트 / 받는 이벤트
없음

## 써도 되는 모듈
platform, task(`TaskQuery.ranBy`, S1c · `chatOfRun`, C2. task는 session을 쓰지 않는다). 패키지 `@moida/transcript` (`modules.json`의 `packages`)

## 지켜야 할 것
- 되풀이된 지적(`rule/`, docs/세션.md 12장): 사람이 친 말만 근거가 된다(`SessionRuleWordsQuery`). 글 · 자리를 고치지 않고 앞줄을 끄고 새 줄을 만든다. 사람이 고치거나 끈 줄은 AI의 답으로 바꾸지 않는다. 권한 · 승인을 줄이는 말은 `SessionRulePolicy.forbidden`이 막는다
- 결론(`note/`)은 원문을 대신하지 않는다: 붙일 때 늘 원문 회차와 함께 싣는다. 사람이 고치거나 끈 줄은 AI의 답으로 바꾸지 않는다
- 기기(`memory`)가 닿는 세션 읽기를 새로 만들면 `SessionShareQuery.hiddenFrom`으로 거르고 `share/session-share.api.test.ts`의 읽기 목록에 더한다 (F3: 한 곳이라도 빠지면 막은 세션이 샌다)
- 누구의 세션인지(A1)는 platform `TeamPeople`로 묻는다: `nameOf`는 혼자 쓰면 null, 부른 사람이면 "(나)". account의 표를 읽지 않고, 메일은 어디에도 싣지 않는다
- 원본(`raw_chunks`)은 고치지 않는다 (트리거가 막는다, 서버 키 교체의 `blob_hash`만 예외). 파서가 바뀌면 `PARSE_REV`를 올려 정리본만 다시 만든다
- 원본 · 정리본은 AI에게 그대로 열지 않는다: 당겨 쓰기 도구(S1c)는 정리본 줄만, 비밀값을 지운 글만
- 트랜잭션 안에서 파일 저장소를 열지 않는다 (받기는 저장을 먼저, 다시 파싱은 읽기를 먼저)
