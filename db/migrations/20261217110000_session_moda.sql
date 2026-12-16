-- migrate:up
-- S1c (2026-12-16, docs/세션.md 5장): 서버 러너가 Moda의 CLI 세션을 넣는다.
-- 러너도 기기라 device_id는 그 러너다. origin으로 사람의 기기(device)와 러너의 Moda 세션(moda)을 가른다.
-- chat_id · task_id는 task 모듈의 id를 값으로만 든다 (모듈 사이 외래키 없음). 서버가 그 러너가 돌린 일인지 확인해 채운다
ALTER TABLE session.sessions
  ADD COLUMN origin text NOT NULL DEFAULT 'device' CHECK (origin IN ('device', 'moda')),
  -- Moda 세션의 대화 (대화 없는 일이면 비어 있다)
  ADD COLUMN chat_id uuid,
  -- Moda 세션을 마지막으로 넣은 일 (재개하면 같은 세션 파일이 여러 일에 걸쳐 자란다)
  ADD COLUMN task_id uuid,
  ADD CONSTRAINT sessions_moda CHECK ((origin = 'moda') = (task_id IS NOT NULL));

-- 대화의 Moda 세션 찾기 (session_find의 chat 거르기)
CREATE INDEX sessions_chat ON session.sessions (space_id, chat_id) WHERE chat_id IS NOT NULL;
-- 공간의 최근 세션 (session_find의 기본 순서)
CREATE INDEX sessions_recent ON session.sessions (space_id, last_at DESC NULLS LAST);

-- migrate:down
DROP INDEX session.sessions_recent;
DROP INDEX session.sessions_chat;
ALTER TABLE session.sessions
  DROP CONSTRAINT sessions_moda,
  DROP COLUMN task_id,
  DROP COLUMN chat_id,
  DROP COLUMN origin;
