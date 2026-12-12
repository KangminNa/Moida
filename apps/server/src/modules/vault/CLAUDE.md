# vault 모듈

## 하는 일
스크랩. 주인과 브라우저 확장이 모아 둔 소재(링크 · 메모 · 사진 · 파일)를 담고 읽는다.
세션 모으기 · wiki · 그래프 · 카테고리 · 변경 묶음 · 세션 정리 · 실행 기록은 2026-12-09에 지웠다 (`20261209210000_drop_vault`, 스키마 `vault`를 지움).
에이전트는 대화 기록 · 계획 · 진행 장부 · 작업 기억(workshop)으로 일을 잇고, CLI 세션은 러너가 자기 컴퓨터에서 세션 키로 이어 받는다 (task `RunLineage`).

## 소유 데이터
스키마 `work` (2026-12-05 S9에 app에서 넘겨받음): baskets, basket_items

## 데이터 묶음
- 스크랩(`basket/`): work.baskets(바구니 줄) + work.basket_items(소재 `BasketItem`: 링크 · 메모 · 사진 · 파일, 담고 지우기만).
  `api/basket/items`(주인만), MCP `basket_get`(소재 읽기) · `keep_page`(브라우저 확장의 "이 페이지 보관": 링크로 담고 읽은 글은 민감정보를 지운 메모(`SensitivePolicy`), 같은 주소는 한 번만).
  파일을 가리키는 칸 `work.basket_items.blob_hash`는 `BlobStore.registerUse`로 등록한다. 찾기는 `BasketFindQuery`(종류 scrap: 제목 · 주소 · 메모)를 platform `FindQuery`에 등록한다. 보관함 종류 · 휴지통(바로 지움)은 platform `LibraryQuery` · `LibraryTrashService`에 등록한다

## 공개 API (`index.ts`)
`VaultModule`, `VaultTools`(스크랩 도구 목록, mcp 모듈이 모아서 연다)

## 내보내는 이벤트 / 받는 이벤트
없음

## 써도 되는 모듈
platform

## 지켜야 할 것
- 원칙 4: vault와 workshop은 서로 의존하지 않고 두 스키마 사이에 외래키를 두지 않는다
- 읽은 글은 저장하기 전에 민감정보를 지운다 (원칙 8)

## 하지 말 것
- task · account · workshop import
