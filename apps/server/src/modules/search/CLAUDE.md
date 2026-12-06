# search 모듈

## 하는 일
Moida 3 검색 ([docs/검색.md](../../../../../docs/검색.md) 13장 S2 · 13b S3 · 13c S4): 바깥 카드(raw)를 모으고, 질문을 받으면 서버가 AI 없이(원칙 6) 질문 읽기 → grep → 관련 붙이기 → 점수 → 모집단까지 정한다.
S3부터 메일로 가입한 사람만 검색하고, 모집단이 글이 된다: 서버가 글 캐시를 고르고, 새 글은 Moda 에이전트가 그 모집단만 보고 쓴다.
AI는 검색 순간이 아니라 규칙 · 가중치를 키운다 (S4 발전 루프: 판정 → 제안 → 서버의 견주기 · 시범 → 관리자 반영). 카드 · 글에 공개 · 비공개가 없다 (2026-12-04 S3).

- `card/`: 카드 (`Card`, 사실 칸 · 연락처 검사 `CardFacts`). 추가만 한다(원칙 2, 트리거 `search.cards_fixed`): 내용은 고치지 않고, 바뀐 내용은 새 카드 + 옛 카드의 `replaced_by`(한 번만).
  같은 내용(`digest`: 주소 · 칸의 sha256)은 공간에 하나라 다시 넣으면 `duplicate`. `grep_text`(카테고리 · 제목 · 한 줄 · 사실 · 인용 · 주제를 소문자로)에 pg_bigm 색인.
  관리자 `api/cards`(목록 · 하나 · 넣기), 에이전트 MCP `save_card`(작업 토큰, `created_by` ai · `task_id`)
- `rule/`: 규칙 (`Rule`, 종류마다의 값 `RuleValues`) · 가중치 판 (`Weights`, 추가만). 관리자 `api/search/rules`(목록 · 쓰기 · 상태) · `api/search/weights`(지금 값 · 판 목록 · 새 판). 관리자가 쓴 규칙은 바로 active, AI 규칙은 견주기를 반영할 때 active. 도움 · 해로움은 루프가 세고(`Rule.credit`), AI 규칙은 해로움 5 이상 · 도움의 2배 넘으면 저절로 retired(이벤트 `search.rule.retired`)
- `query/`: 검색 흐름. 질문 읽기 `QueryReading`(기본 사전 + 쓰는 규칙, 날짜는 Asia/Seoul) · 점수 `SearchScore`(근거 why) · 모집단 `Population`(상위 30 + 관련 10, 해시 = 카드 id들 + 가중치 판 + 쓴 규칙).
  `SearchQuery.collectLive`가 시범 중이면 질문 열쇠로 쪽을 골라(`TrialRules.inPilot`) 정하고(읽기만, 후보 판의 해시에는 견주기 id가 붙는다), `SearchService.search`가 기록(`search.queries`) · 모집단(`search.populations`, 해시마다 한 번) · 글 고르기 · 글 일 열기 · 세기를 한 트랜잭션에 남긴다.
  `POST api/search { q, limit }`(기록 · 횟수 · 글 일이 남아 POST, GET 정리 G3 2026-12-06. 가입한 사람 · 관리자, 아니면 401 `login_required`, 가입한 사람마다 1분 30번), 관리자 `GET api/search/plan`(시험대, 기록하지 않음), MCP `search_cards`(read_public · read_all, 모든 카드, 글 없음)
  응답 모양 파일 `search.view.ts`에 글 하나(`ArticleView`) · 남은 횟수(`QuotaLeftView`) · 내 정보(`ReaderMeView`)도 둔다: view는 다른 view 파일을 가져오지 못한다
  출처 링크 `GET api/search/go/:queryId/:cardId`(누구나, 그 검색의 모집단 카드만 302, 처음 누름만 `clicks`, `ClickService`)
- `judgment/`: 판정 (`Judgment`, 0 · 1 · 2, 추가만). `JudgmentQuery.grades`는 (key, 카드)마다 관리자의 마지막 판정, 없으면 AI의 것. 관리자 `api/search/judgments`, MCP `save_judgments`(판정 일의 작업 토큰, 표본 밖 422 `outside_batch`)
- `golden/`: 골든 질문 (`Golden`, 관리자는 active · AI는 candidate, 고른 것 50개, 일마다 5개). 관리자 `api/search/goldens`, MCP `propose_golden`(제안 일의 작업 토큰). 꼭 나올 카드가 모두 만료 · 교체면 쉰다(`GoldenQuery.live`)
- `trial/`: 견주기 (`Trial`: comparing → piloting · won · lost → adopted · dropped, 열린 것은 공간에 하나). 지표 `SearchMetrics`(nDCG@10 · recall@30) · 판단 `TrialRules`(통과 · 나빠진 질문 · 시범 20% · 끝 · 판정) · 판 `TrialSet`(지금 규칙 + 견주기 = 후보 판), 견주어 보기 `SearchBench`(골든 + 판정한 질문을 지금 판 · 후보 판으로 다시 찾는다, 규칙마다 빼고 잰 도움 · 해로움).
  관리자 `api/search/trials`(목록 · 하나 · 쓰기 · adopt · drop), MCP `propose_search_trial`. won이 되면 이벤트 `search.trial.won`
- `loop/`: 발전 루프 (`LoopRun`: judge · tune · credit, 공간마다 하루 하나). `SearchLoopJob`(10분마다)이 판정 일 열기 · 닫기(30분) → 제안 일 열기 · 닫기 → 도움 세기 → 견주기 · 시범 한 걸음. 표본 `LoopPick`(질문 20 × 카드 10, 지난 7일, 시범 질문 먼저).
  관리자 `api/search/loop`(성적판 · 지금 돌리기), MCP `search_judge_batch` · `search_tune_batch`(그 루프 일의 작업 토큰만)
- 회원 (2026-12-05 작업장 W1a): 가입한 사람 · 로그인 · 약관은 account의 회원(`account.members`, `api/members`)으로 옮겼다. search는 회원 id(칸 이름은 그대로 `reader_id`)만 갖는다. 요청자는 account의 `ActorGuard`가 정한 platform `MemberActor`, 쓰기는 platform `SameSiteGuard`. 앉을 자리 판단은 `query/reader-seat.policy.ts`의 `ReaderSeat`(회원 · 관리자 · 그 밖 401). 내 정보 `GET api/search/me`(주소 · 가입한 때는 platform `MemberDirectory`, 남은 횟수), 구독 메일의 받는 주소도 보낼 때 `MemberDirectory`로 읽는다. 옛 표 `readers` · `reader_sessions` · `terms`는 기록으로만 남는다 (넣기 · 고치기 · 지우기를 트리거가 막는다)
- `quota/`: 횟수 (`Quota`: 무료 · 주마다 · 공간 하루 새 글, 줄이 없으면 기본 10 · 3 · 100) · 세기 (`Use`, 추가만, `UseCharge`: 무료 먼저, 주는 월요일 0시 한국 시간 `QuotaRules`). 관리자 `GET · PUT api/search/quota`(version).
  글을 받은 검색만 센다: 캐시 글은 검색할 때, 새 글은 저장할 때. 같은 주의 같은 질문은 한 번 (`unique(reader_id, key, week_start)`)
- `article/`: 글 · 글 일. 글 고르기 `ArticleOffer`(empty · quota · ready · writing · limit · diff · new, 앞 글 14일 `Article.DIFF_DAYS`), 글 일 `Write`(열 때 `task.task.requested` kind `search_write`를 같은 트랜잭션에, 도는 글 일은 (key, 해시)마다 하나, 10분 지나면 failed로 봄, 두 번 떨어지면 failed), 서버 검사 `ArticleCheck`(모집단 밖 카드 · 길이 · 카드 글을 40자 넘게 옮김 · 금지 말과 주소 · 전화 `banned.json`).
  `api/articles`(가입한 사람 · 관리자: 지난 글 · 글 하나), `api/search/writes`(관리자: 목록, 가입한 사람 · 관리자: 하나), MCP `search_population` · `save_article`(그 글 일의 작업 토큰만)
- `subscription/`: 구독 (`Subscription`: 질문 글 · 때 daily · weekly · once · 모양 newsletter · list · calendar, active → stopped · done). 사람마다 되풀이 구독은 `quota.subscriptions_max`(기본 1, 0이면 422 `subscriptions_closed`), 넘으면 409 `subscription_exists` · `replace`로 바꾸기, 같은 질문 열쇠는 409 `already_subscribed`. once는 요청 글이 만들고 `requests_open`으로 센다.
- 뉴스레터 프로젝트의 자동화 (C, 2026-12-06): `search-automations.ts`가 platform `ProjectAutomations`에 뉴스레터 프로젝트의 반복 일 넷(수집 · 회차 · 판정 · 제안)을 등록한다. 시계는 search 그대로이고 프로젝트 화면은 읽기만 한다
  `api/subscriptions`(가입한 사람: 내 구독 · 구독하기 · 바꾸기 · 그만), 해지 링크 `api/subscriptions/unsubscribe?t=`(로그인 없이, t = id + HMAC `UnsubscribeToken`, GET은 보기만 · POST는 늘 204, 메일 앱의 원클릭 해지도 여기)
- `letter/`: 구독 메일 (S5a, docs/검색.md 13d). 회차 `Issue`(흐름 = 질문 열쇠 · 때 · 모양의 그날 한 통: collecting → writing → ready → sending → sent, 또는 skipped. 지난 30일 회차에 실은 카드는 빼고, 새 카드가 없으면 no_news) · 보내기 줄 `Delivery`(회차 × 구독, 3번 실패하면 failed, 메일 한도에 막히면 pending 그대로).
  때는 `LetterClock`(Asia/Seoul: 04~06 수집, 07 회차, 매일 수집이 돌면 08까지 기다림, 매주는 금요일), 본문은 `LetterBody`(list · calendar는 카드 그대로, newsletter는 글 일). `SearchLetterJob`(5분마다)이 요청 글 다시 찾기 → 글 일 보기 → 회차 만들기 → 자동 보내기 → 보내기.
  관리자 `api/search/letters`(목록 · 미리 보기 · send · skip, 422 `not_ready`). 자동 보내기 `quota.letters_auto`가 켜져 있으면 ready는 승인 없이 간다 (원칙 7의 예외, 2026-12-04). 메일은 platform `LetterMail`(웹 주소 · 메일 플러그인이 없으면 422 `mail_closed`)
- 작업장 발행분 (W4c, 2026-12-06, docs/검색.md 13d.x · 작업장.md 15.3): `SearchPublishers`가 platform `Publishers`에 `letter`를 등록한다. `LetterPublish`: 보낼 곳 = 살아 있는 되풀이 구독의 흐름(열쇠 `때|모양|질문 열쇠`, 이름은 관리자에게만 가는 질문 글), 받기 = 계획마다 회차 하나(`Issue.published`: `origin = 'workshop'` · `origin_ref`, 처음부터 ready, 바로 `IssueCompose.release`, 받는 사람 0이면 422 `no_readers`), 카드뉴스 장은 `issue_images` + 서명한 링크(`LetterImageToken`, `SecretBox.derive('search-letter-image')`, 내려주기 `LetterImageController` `GET api/letter-images/:token`, 누구나 · 틀리면 404). 그날 흐름의 회차 만들기 · 고르기(`ofSlot` · `dueStreams`)는 `origin = 'search'`만 본다. `LetterPublish`도 회차 · 보내기 줄 · 그림을 함께 쓰는 예외
- `collect/`: 수집 (S5b, 13e · 17장). 주제 칸 `Topic`(카테고리 · 지역, AI가 올리면 candidate · 관리자가 켜면 active) · 수집 `Collect`(칸 또는 질문 열쇠 하나를 리서처 일 한 번: collecting → done · failed(1시간), 열 때 `task.task.requested` kind `search_collect`, 한 수집 카드 30장). 요청 글 `RequestService`(카드 3장 이상이면 422 `already_found`, 같은 칸의 도는 수집에 함께 탄다, once 구독 + 수집을 기다리는 회차). 매일 수집 `SearchCollectJob`(10분마다, 04~06시에 구독 · 검색 · 요청 순으로 칸을 골라 `collects_daily`의 80%까지).
  가입한 사람 `POST api/search/requests`, 관리자 `api/search/collects` · `api/search/topics`, MCP `search_collect_brief` · `finish_collect`(그 수집 일의 작업 토큰만), `save_card`의 `collect_id`

- `feed/`: API 수집 (S6, 13f). `Feed`(주제 칸 하나의 공공데이터 API, 서비스 키는 `SecretBox`로 잠금 · `address`가 트랜잭션 밖에서만 푼다) · 칸 맞추기 `FeedItems`(틀의 `{자리}` → 카드 칸, 50개까지) · 부르기 `FeedGateway`(GET · https · 넘겨주기 없음 · JSON 2MB · 20초, 오류에 주소를 싣지 않는다).
  `FeedService`가 한 번 돌기(읽기 → 트랜잭션 밖 부르기 → 카드들 + 결과 한 트랜잭션, `created_by` collector · `feed_id`), `SearchFeedJob`(10분마다, 03시에 켠 칸의 켠 API를 하루 한 번). 수집 한도를 쓰지 않는다. 서버 키 교체는 `SecretRotation`의 `search.feeds`.
  관리자 `api/search/feeds`(목록 · 더하기 · 바꾸기 · `:id/run`), 주제 칸 더하기 `POST api/search/topics`
- `archive/`: 백업의 search 몫 (작업장 W5, 2026-12-06, docs/보관형식.md). `SearchArchiveQuery`가 `search/<표>.json`(topics · feeds(API 키 칸은 빼고) · cards · rules · weights · goldens, 다른 모듈을 가리키는 `task_id` · 싣지 않는 `collect_id`는 비움)을 내보내고, 복원 `SearchRestore`(platform `ArchiveTableSet`)가 같은 순서로 넣는다. 구독자 · 구독 · 회차 · 검색 기록 · 판정 · 견주기 · 글은 싣지 않는다

## 소유 데이터
스키마 `search`: cards(추가만 · replaced_by만 바뀜), rules, weights(추가만), populations(추가만), queries(추가만), readers · reader_sessions · terms(2026-12-05 account로 옮긴 기록, 쓰지 않음), quota, articles(추가만), writes, uses(추가만), judgments(추가만), goldens, trials, loop_runs, clicks(추가만), topics, collects, feeds, subscriptions, issues, deliveries, issue_images(추가만, W4c)

## 데이터 묶음
- 카드: cards
- 규칙 · 가중치 판: rules / weights (같은 폴더 `rule/`, 저장소는 따로)
- 검색 기록: queries + populations (기록과 모집단은 한 트랜잭션에)
- 횟수: quota / 세기: uses
- 글 일: writes / 글: articles (저장할 때 같은 트랜잭션에서 세기)
- 판정: judgments / 골든 질문: goldens / 견주기: trials / 루프 일: loop_runs / 누름: clicks
- 검색 한 번은 기록 · 글 일 · 세기를 함께 쓴다: `SearchService`가 여러 저장소를 쓰는 예외 (객체설계 4장, task의 `ExternalToolService`와 같은 까닭)
- 견주기 반영은 규칙 · 가중치 판 · 견주기를 한 번에 쓴다: `TrialService.adopt`가 그 묶음들의 저장소를 함께 쓰는 예외 (같은 까닭)
- 구독: subscriptions / 회차 · 보내기: issues + deliveries / 주제 칸: topics / 수집: collects
- 회차는 글 일 · 모집단 · 보내기 줄을 함께 쓴다: `IssueCompose` · `LetterService` · `DeliveryService`(보내고 세기 `UseCharge`)가 그 저장소들을 함께 쓰는 예외 (같은 까닭)
- API 수집: feeds. 한 번 돌기는 카드와 결과를 함께 쓴다: `FeedService`가 `CardRepository`를 쓰는 예외 (같은 까닭)
- 요청 글은 구독 · 칸 · 수집 · 회차를 한 번에 만든다: `RequestService`가 예외. `CardService`는 수집의 카드 한도를 `CollectRepository`로 본다

## 공개 API (`index.ts`)
`SearchModule`, `SearchTools`(MCP 도구 목록, mcp 모듈이 모은다), `SearchLoopJob`(모듈 밖 시험 `testing/search-loop`이 루프를 한 번 돌린다), `SearchLetterJob` · `SearchCollectJob`(시험 `testing/search-letters`)

## 내보내는 이벤트
- `task.task.requested` (task의 주제): 글 일을 열 때 `{ requestId: search-write:<글 일>, kind: search_write, title, instruction, payload: { writeId }, priority }`. task가 대표(Moda)에게 맡긴다 (S4부터 주인의 구독 엔진에서도)
- `task.task.requested`: 루프 일을 열 때 `{ requestId: search-judge:<루프 일> · search-tune:<루프 일>, kind: search_judge · search_tune, payload: { runId }, priority: -6 }`
- `task.task.requested`: 수집을 열 때 `{ requestId: search-collect:<수집>, kind: search_collect, payload: { collectId }, priority: 요청 5 · 매일 -4 }`
- `search.issue.ready` (알림 묶음, 콘솔 검색 › 구독 메일) · `search.topic.candidate` (알림 묶음, 콘솔 검색 › 수집)
- `search.trial.won` `{ trialId, why }` (알림 바로, 콘솔 검색 › 성적) · `search.rule.retired` `{ ruleId, kind, term, helpful, harmful }` (알림 묶음, 콘솔 검색 › 규칙). 주제는 `search.events.json`, 알림은 `search-notices.ts`

## 받는 이벤트
없음

## 써도 되는 모듈
platform (회원 주소는 등록부 `MemberDirectory`로, account를 가져오지 않는다. 작업장 발행분은 `Publishers`에 등록만 한다)

## 지켜야 할 것
- 검색 순간에 AI를 부르지 않는다 (원칙 6). 규칙 · 가중치가 바뀔 때만 결과가 바뀐다
- 검색 기록에 누가 물었는지(IP · 주소)를 남기지 않는다 (`asked_by`만). IP는 시도 제한의 열쇠로 서버 메모리에서만
- 코드 요청의 답은 늘 204: 가입한 주소인지 드러내지 않는다
- 글은 서버 검사를 통과해야 저장한다. 에이전트가 받는 모집단 · 판정 표본에는 카드 주소를 싣지 않는다
- AI는 관리자 규칙을 내리지 못하고(422 `owner_rule`), 견주기를 반영하지 못한다 (원칙 3 · 7). 시범을 건너뛰는 것도 관리자의 견주기만
- 누름에 누른 사람을 남기지 않는다 (검색 기록과 같다)
- 보내기 줄에 메일 주소를 적지 않는다 (보낼 때 가입한 사람에서 읽고, 탈퇴했으면 skipped). 메일마다 원클릭 해지
- 메일 보내기(바깥 호출)는 트랜잭션 밖에서: 잡기 → 보내기 → 적기
- 카드에 개인 연락처를 받지 않고, 뉴스 카드에는 원문 인용을 받지 않는다
- LIKE에 넣는 낱말은 `CardQuery.literal`로 특수 글자를 글자 그대로

## 하지 말 것
- 다른 모듈 import, 다른 스키마에 SQL (글 일은 이벤트로 task에)
- 카드 · 글 내용을 고쳐 쓰기 (새 카드 + `replaced_by`, 글은 새 줄)
