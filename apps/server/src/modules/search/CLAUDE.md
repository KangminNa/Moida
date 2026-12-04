# search 모듈

## 하는 일
Moida 3 검색 ([docs/검색.md](../../../../../docs/검색.md) 13장 S2 · 13b S3): 바깥 카드(raw)를 모으고, 질문을 받으면 서버가 AI 없이(원칙 6) 질문 읽기 → grep → 관련 붙이기 → 점수 → 모집단까지 정한다.
S3부터 메일로 가입한 사람만 검색하고, 모집단이 글이 된다: 서버가 글 캐시를 고르고, 새 글은 Moda 에이전트가 그 모집단만 보고 쓴다.
AI는 검색 순간이 아니라 규칙 · 가중치를 키운다 (S4). 카드 · 글에 공개 · 비공개가 없다 (2026-12-04 S3).

- `card/`: 카드 (`Card`, 사실 칸 · 연락처 검사 `CardFacts`). 추가만 한다(원칙 2, 트리거 `search.cards_fixed`): 내용은 고치지 않고, 바뀐 내용은 새 카드 + 옛 카드의 `replaced_by`(한 번만).
  같은 내용(`digest`: 주소 · 칸의 sha256)은 공간에 하나라 다시 넣으면 `duplicate`. `grep_text`(카테고리 · 제목 · 한 줄 · 사실 · 인용 · 주제를 소문자로)에 pg_bigm 색인.
  관리자 `api/cards`(목록 · 하나 · 넣기), 에이전트 MCP `save_card`(작업 토큰, `created_by` ai · `task_id`)
- `rule/`: 규칙 (`Rule`, 종류마다의 값 `RuleValues`) · 가중치 판 (`Weights`, 추가만). 관리자 `api/search/rules`(목록 · 쓰기 · 상태) · `api/search/weights`(지금 값 · 판 목록 · 새 판). 관리자가 쓴 규칙은 바로 active, AI의 후보 · 견주기는 S4
- `query/`: 검색 흐름. 질문 읽기 `QueryReading`(기본 사전 + 쓰는 규칙, 날짜는 Asia/Seoul) · 점수 `SearchScore`(근거 why) · 모집단 `Population`(상위 30 + 관련 10, 해시 = 카드 id들 + 가중치 판 + 쓴 규칙).
  `SearchQuery.collect`가 정하고(읽기만), `SearchService.search`가 기록(`search.queries`) · 모집단(`search.populations`, 해시마다 한 번) · 글 고르기 · 글 일 열기 · 세기를 한 트랜잭션에 남긴다.
  `GET api/search`(가입한 사람 · 관리자, 아니면 401 `login_required`, 가입한 사람마다 1분 30번), 관리자 `GET api/search/plan`(시험대, 기록하지 않음), MCP `search_cards`(read_public · read_all, 모든 카드, 글 없음)
  응답 모양 파일 `search.view.ts`에 글 하나(`ArticleView`) · 남은 횟수(`QuotaLeftView`) · 내 정보(`ReaderMeView`)도 둔다: view는 다른 view 파일을 가져오지 못한다
- `reader/`: 가입한 사람 (`Reader`, 세션 `ReaderSession`). 메일 6자리 코드(platform `VerifyCodes` · `CodeMail` · `AttemptLimiter`)가 가입이자 로그인, 처음 주소는 지금 약관 두 판에 동의해야 한다(422 `consent_required` · 약관이 없으면 `terms_closed`). 쿠키 `moida_reader`(https면 `__Host-`, 30일), 세션은 토큰 해시로만.
  `ReaderGuard`(컨트롤러마다)가 쿠키를 읽어 platform `ReaderActor`(권한 없음)를 만들고, 쓰기는 같은 출처만 받는다. 자리는 `ReaderPlace`(기본 도메인의 `siteSpaceId`, 없으면 404). 앉을 자리 판단은 `ReaderSeat`(가입한 사람 · 관리자 · 그 밖 401).
  `api/readers`(code · verify · me · logout · 탈퇴 `DELETE me` · 관리자 `admin`). 탈퇴는 email · email_key를 지우고 모든 세션을 끝낸다 (원칙 2의 개인정보 예외)
- `terms/`: 약관 · 개인정보처리방침 (`Term`, 추가만 하는 판). 누구나 `GET api/readers/terms`, 관리자 `POST api/readers/terms`(requestId)
- `quota/`: 횟수 (`Quota`: 무료 · 주마다 · 공간 하루 새 글, 줄이 없으면 기본 10 · 3 · 100) · 세기 (`Use`, 추가만, `UseCharge`: 무료 먼저, 주는 월요일 0시 한국 시간 `QuotaRules`). 관리자 `GET · PUT api/search/quota`(version).
  글을 받은 검색만 센다: 캐시 글은 검색할 때, 새 글은 저장할 때. 같은 주의 같은 질문은 한 번 (`unique(reader_id, key, week_start)`)
- `article/`: 글 · 글 일. 글 고르기 `ArticleOffer`(empty · quota · ready · writing · limit · diff · new, 앞 글 14일 `Article.DIFF_DAYS`), 글 일 `Write`(열 때 `task.task.requested` kind `search_write`를 같은 트랜잭션에, 도는 글 일은 (key, 해시)마다 하나, 10분 지나면 failed로 봄, 두 번 떨어지면 failed), 서버 검사 `ArticleCheck`(모집단 밖 카드 · 길이 · 카드 글을 40자 넘게 옮김 · 금지 말과 주소 · 전화 `banned.json`).
  `api/articles`(가입한 사람 · 관리자: 지난 글 · 글 하나), `api/search/writes`(관리자: 목록, 가입한 사람 · 관리자: 하나), MCP `search_population` · `save_article`(그 글 일의 작업 토큰만)

## 소유 데이터
스키마 `search`: cards(추가만 · replaced_by만 바뀜), rules, weights(추가만), populations(추가만), queries(추가만), readers, reader_sessions, terms(추가만), quota, articles(추가만), writes, uses(추가만)

## 데이터 묶음
- 카드: cards
- 규칙 · 가중치 판: rules / weights (같은 폴더 `rule/`, 저장소는 따로)
- 검색 기록: queries + populations (기록과 모집단은 한 트랜잭션에)
- 가입한 사람: readers + reader_sessions
- 약관: terms
- 횟수: quota / 세기: uses
- 글 일: writes / 글: articles (저장할 때 같은 트랜잭션에서 세기)
- 검색 한 번은 기록 · 글 일 · 세기를 함께 쓴다: `SearchService`가 여러 저장소를 쓰는 예외 (객체설계 4장, task의 `ExternalToolService`와 같은 까닭)

## 공개 API (`index.ts`)
`SearchModule`, `SearchTools`(MCP 도구 목록, mcp 모듈이 모은다)

## 내보내는 이벤트
- `task.task.requested` (task의 주제): 글 일을 열 때 `{ requestId: search-write:<글 일>, kind: search_write, title, instruction, payload: { writeId }, priority }`. task가 대표(Moda)에게 맡기고, API 키 엔진에서만 빌려 준다

## 받는 이벤트
없음

## 써도 되는 모듈
platform

## 지켜야 할 것
- 검색 순간에 AI를 부르지 않는다 (원칙 6). 규칙 · 가중치가 바뀔 때만 결과가 바뀐다
- 검색 기록에 누가 물었는지(IP · 주소)를 남기지 않는다 (`asked_by`만). IP는 시도 제한의 열쇠로 서버 메모리에서만
- 코드 요청의 답은 늘 204: 가입한 주소인지 드러내지 않는다
- 글은 서버 검사를 통과해야 저장한다. 에이전트가 받는 모집단에는 카드 주소를 싣지 않는다
- 카드에 개인 연락처를 받지 않고, 뉴스 카드에는 원문 인용을 받지 않는다
- LIKE에 넣는 낱말은 `CardQuery.literal`로 특수 글자를 글자 그대로

## 하지 말 것
- 다른 모듈 import, 다른 스키마에 SQL (글 일은 이벤트로 task에)
- 카드 · 글 내용을 고쳐 쓰기 (새 카드 + `replaced_by`, 글은 새 줄)
