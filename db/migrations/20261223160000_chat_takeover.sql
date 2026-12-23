-- migrate:up
-- O5c 세션 이어받기 (2026-12-23, docs/팀.md 8장). 새 세션이 다른 세션의 몇 회차까지를 물려받는가.
-- 앞 이야기는 옮겨 적지 않는다: 일을 빌려줄 때 원본에서 그 회차까지만 읽어 붙인다 (원본은 그대로)
ALTER TABLE task.chats ADD COLUMN taken_chat_id uuid REFERENCES task.chats(id);
-- 사람이 직접 쓴 Claude Code · Codex 세션 (session의 표라 외래키 없음)
ALTER TABLE task.chats ADD COLUMN taken_session_id uuid;
ALTER TABLE task.chats ADD COLUMN taken_turn integer;
ALTER TABLE task.chats ADD CONSTRAINT chats_taken CHECK (
  num_nonnulls(taken_chat_id, taken_session_id) = num_nonnulls(taken_turn)
  AND (taken_turn IS NULL OR taken_turn >= 1)
);
CREATE INDEX chats_taken_chat ON task.chats (taken_chat_id) WHERE taken_chat_id IS NOT NULL;
CREATE INDEX chats_taken_session ON task.chats (taken_session_id) WHERE taken_session_id IS NOT NULL;

-- 원격의 브랜치에서 시작하는 사본: 만들기 전에 그 브랜치를 받아 온다. repo는 그 저장소의 주소(호스트/이름)이고
-- 앱이 원본 폴더의 원격과 견준다 (비어 있으면 견주지 않는다). 다시 만들 때도 같은 값을 쓴다
ALTER TABLE hub.workspaces ADD COLUMN from_remote boolean NOT NULL DEFAULT false;
ALTER TABLE hub.workspaces ADD COLUMN repo text;
ALTER TABLE hub.workspaces ADD CONSTRAINT workspaces_from_remote CHECK (NOT from_remote OR from_ref IS NOT NULL);
ALTER TABLE hub.workspaces ADD CONSTRAINT workspaces_repo CHECK (length(repo) <= 500);

-- migrate:down
ALTER TABLE hub.workspaces DROP CONSTRAINT workspaces_repo;
ALTER TABLE hub.workspaces DROP CONSTRAINT workspaces_from_remote;
ALTER TABLE hub.workspaces DROP COLUMN repo;
ALTER TABLE hub.workspaces DROP COLUMN from_remote;
DROP INDEX task.chats_taken_session;
DROP INDEX task.chats_taken_chat;
ALTER TABLE task.chats DROP CONSTRAINT chats_taken;
ALTER TABLE task.chats DROP COLUMN taken_turn;
ALTER TABLE task.chats DROP COLUMN taken_session_id;
ALTER TABLE task.chats DROP COLUMN taken_chat_id;
