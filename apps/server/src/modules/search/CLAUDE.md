# search 모듈

## 하는 일
Moida 3 검색 S2 ([docs/검색.md](../../../../../docs/검색.md) 13장): 바깥 카드(raw)를 모으고, 질문을 받으면 서버가 AI 없이(원칙 6) 질문 읽기 → grep → 관련 붙이기 → 점수 → 모집단까지 정한다.
AI는 검색 순간이 아니라 규칙 · 가중치를 키운다 (S4). 글 쓰기 · 캐시는 S3.

- `card/`: 카드 (`Card`, 사실 칸 · 연락처 검사 `CardFacts`). 추가만 한다(원칙 2, 트리거 `search.cards_fixed`): 내용은 고치지 않고, 바뀐 내용은 새 카드 + 옛 카드의 `replaced_by`(한 번만). 바꿀 수 있는 것은 공개 여부뿐.
  같은 내용(`digest`: 주소 · 칸의 sha256)은 공간에 하나라 다시 넣으면 `duplicate`. `grep_text`(카테고리 · 제목 · 한 줄 · 사실 · 인용 · 주제를 소문자로)에 pg_bigm 색인.
  관리자 `api/cards`(목록 · 하나 · 넣기 · `:id/visibility`), 에이전트 MCP `save_card`(작업 토큰, 늘 비공개 · `created_by` ai · `task_id`)
- `rule/`: 규칙 (`Rule`, 종류마다의 값 `RuleValues`) · 가중치 판 (`Weights`, 추가만). 관리자 `api/search/rules`(목록 · 쓰기 · 상태) · `api/search/weights`(지금 값 · 판 목록 · 새 판). 관리자가 쓴 규칙은 바로 active, AI의 후보 · 견주기는 S4
- `query/`: 검색 흐름. 질문 읽기 `QueryReading`(기본 사전 + 쓰는 규칙, 날짜는 Asia/Seoul) · 점수 `SearchScore`(근거 why) · 모집단 `Population`(상위 30 + 관련 10, 해시 = 카드 id들 + 가중치 판 + 쓴 규칙).
  `SearchQuery.collect`가 정하고(읽기만), `SearchService.search`가 기록(`search.queries`) · 모집단(`search.populations`, 해시마다 한 번)을 한 트랜잭션에 남긴다.
  누구나 `GET api/search`(방문자는 기본 도메인의 공간 `siteSpaceId` · 공개 카드만 · 곳마다 1분 30번), 관리자 `GET api/search/plan`(시험대: 비공개까지 · 쓴 규칙 · 가중치 판, 기록하지 않음), MCP `search_cards`(read_public · read_all, read_all이면 비공개까지)

## 소유 데이터
스키마 `search`: cards(추가만 · 공개 여부와 replaced_by만 바뀜), rules, weights(추가만), populations(추가만), queries(추가만)

## 데이터 묶음
- 카드: cards
- 규칙 · 가중치 판: rules / weights (같은 폴더 `rule/`, 저장소는 따로)
- 검색 기록: queries + populations (기록과 모집단은 한 트랜잭션에)

## 공개 API (`index.ts`)
`SearchModule`, `SearchTools`(MCP 도구 목록, mcp 모듈이 모은다)

## 내보내는 이벤트 / 받는 이벤트
없음 (S2)

## 써도 되는 모듈
platform

## 지켜야 할 것
- 검색 순간에 AI를 부르지 않는다 (원칙 6). 규칙 · 가중치가 바뀔 때만 결과가 바뀐다
- 공개 여부는 grep 조건에서 먼저 거르고 그 안에서 점수 · 개수를 센다 (원칙 5)
- 검색 기록에 누가 물었는지(IP 등)를 남기지 않는다. IP는 시도 제한의 열쇠로 서버 메모리에서만
- 카드에 개인 연락처를 받지 않고, 뉴스 카드에는 원문 인용을 받지 않는다
- LIKE에 넣는 낱말은 `CardQuery.literal`로 특수 글자를 글자 그대로

## 하지 말 것
- 다른 모듈 import, 다른 스키마에 SQL
- 카드 내용을 고쳐 쓰기 (새 카드 + `replaced_by`)
