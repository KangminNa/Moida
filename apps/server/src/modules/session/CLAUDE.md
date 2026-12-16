# session 모듈

## 하는 일
기기가 올린 Claude Code · Codex 세션 파일의 원본과 정리본 (S1b, 2026-12-16, [docs/세션.md](../../../../../docs/세션.md)).
원본은 바이트 자리로 이어 붙이기만 하고, 정리본은 서버가 원본에서 만든다 (파서 `@moida/transcript`, CLI와 같은 것).
요약 카드(S1d) · 당겨 쓰기 도구(S1c) · 화면(S1f)은 아직 없다.

## 소유 데이터
스키마 `session`: sessions, raw_chunks(추가만), lines(원본에서 다시 만드는 사본), unknowns

## 데이터 묶음
- 받기 (`push/`): `Session`(엔티티, 파일 하나 = 세션 하나) · `SessionPushService` · MCP `session_push`(`Actor.SESSIONS`, 기기만).
  - 원본 조각은 트랜잭션 밖에서 gzip → `SecretBox.sealBytes` → `BlobStore.save` (`SessionRaw`). 서버 키를 바꾸면 `MOIDA_SECRET_KEY_OLD`가 있는 동안만 열린다 (다시 잠그기는 S1f)
  - 트랜잭션 안에서 세션 줄을 잠그고(`SessionRepository.lockFile`) 자리를 본다: 이어짐 · 겹침(`duplicate`) · 409 `session_gap`(`expected`)
  - 읽기는 `SessionParsePolicy` 한 곳: 앞 조각의 `parse_state`(파서 상태 + 끊긴 마지막 줄의 꼬리)에서 이어 읽는다. `finish`는 부르지 않는다
  - 정리본 줄의 글은 `SensitivePolicy`로 비밀값을 지운 뒤 넣는다. 같은 `source_ref`는 한 번만
  - 부모(하위 에이전트 · 포크)는 같은 기기 · 도구에서 `source_id`로 찾고, 부모가 늦게 오면 `adoptChildren`이 잇는다
- 다시 파싱 (`SessionReparseService`): 시작할 때 `parse_rev < SessionParsePolicy.REV`인 세션을 원본에서 다시 만든다. 원본 열기는 트랜잭션 밖, 갈아 끼우기는 잠근 뒤 `raw_bytes`가 그대로일 때만
- 파일 청소: `session.raw_chunks.blob_hash`를 `BlobStore.registerUse`에 등록 (`SessionQuery.usedBlobs`)

## 내보내는 이벤트 / 받는 이벤트
없음

## 써도 되는 모듈
platform. 패키지 `@moida/transcript` (`modules.json`의 `packages`)

## 지켜야 할 것
- 원본(`raw_chunks`)은 고치지 않는다 (트리거가 막는다). 파서가 바뀌면 `PARSE_REV`를 올려 정리본만 다시 만든다
- 원본 · 정리본은 AI에게 그대로 열지 않는다: 당겨 쓰기 도구(S1c)는 정리본 줄만, 비밀값을 지운 글만
- 트랜잭션 안에서 파일 저장소를 열지 않는다 (받기는 저장을 먼저, 다시 파싱은 읽기를 먼저)
