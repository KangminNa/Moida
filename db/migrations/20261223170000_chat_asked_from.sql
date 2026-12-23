-- migrate:up
-- A2 쓰던 도구에서 Moda에게 맡기기 (2026-12-23, docs/허브.md 5v). 사람의 Claude Code · Codex가 Moida 앱을 거쳐 연 세션이면 그 도구.
-- 콘솔이 "Claude Code에서 맡김"으로 보인다
ALTER TABLE task.chats ADD COLUMN asked_from text;
ALTER TABLE task.chats ADD CONSTRAINT chats_asked_from CHECK (asked_from IN ('claude_code', 'codex'));

-- migrate:down
ALTER TABLE task.chats DROP CONSTRAINT chats_asked_from;
ALTER TABLE task.chats DROP COLUMN asked_from;
