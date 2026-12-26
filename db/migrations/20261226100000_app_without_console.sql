-- migrate:up
-- 앱에서 콘솔을 빼며 (2026-12-26, docs/허브.md 5f장): 앱이 사람 대신 웹에 로그인하던 길을 지운다.
-- 콘솔은 웹에서 사람이 직접 로그인해 본다. 입장권으로 연 로그인은 그 창이 없어졌으니 끝낸다
UPDATE account.web_sessions SET revoked_at = now() WHERE device_id IS NOT NULL AND revoked_at IS NULL;
DROP INDEX account.web_sessions_device_idx;
ALTER TABLE account.web_sessions DROP COLUMN device_id;
DROP TABLE account.enter_tickets;

-- 앱의 대화창에서 연 대화를 웹 · Claude Code · Codex에서 연 것과 구분한다 (Moda 일 탭)
ALTER TABLE task.chats DROP CONSTRAINT chats_asked_from;
ALTER TABLE task.chats ADD CONSTRAINT chats_asked_from CHECK (asked_from IN ('claude_code', 'codex', 'app'));

-- migrate:down
UPDATE task.chats SET asked_from = NULL WHERE asked_from = 'app';
ALTER TABLE task.chats DROP CONSTRAINT chats_asked_from;
ALTER TABLE task.chats ADD CONSTRAINT chats_asked_from CHECK (asked_from IN ('claude_code', 'codex'));

CREATE TABLE account.enter_tickets (
  ticket_hash text PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES account.devices(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES account.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT enter_tickets_short CHECK (expires_at <= created_at + interval '5 minutes')
);
CREATE INDEX enter_tickets_device ON account.enter_tickets (device_id, created_at DESC);
CREATE INDEX enter_tickets_expires ON account.enter_tickets (expires_at);
ALTER TABLE account.web_sessions
  ADD COLUMN device_id uuid REFERENCES account.devices (id) ON DELETE CASCADE;
CREATE INDEX web_sessions_device_idx ON account.web_sessions (device_id) WHERE device_id IS NOT NULL;
