-- migrate:up
-- 일하는 중에 보낸 말을 도는 AI가 바로 받는다 (2026-12-29, docs/허브.md 5g-2장).
-- hears: 그 실행이 도중에 온 말을 받을 수 있는가 (러너가 next_jobs의 hears로 알린 엔진의 대화 회차).
-- 소식 heard: 그 말을 AI가 읽었거나(read) 읽기 전에 끝나 따로 답하게 됐다(left). 어느 말인지는 data.says
ALTER TABLE task.task_runs ADD COLUMN hears boolean NOT NULL DEFAULT false;
ALTER TABLE task.chat_updates DROP CONSTRAINT chat_updates_kind_check;
ALTER TABLE task.chat_updates ADD CONSTRAINT chat_updates_kind_check CHECK (kind IN
  ('member_done', 'member_failed', 'progress', 'decision', 'assumption', 'appended', 'reply', 'final',
   'failed', 'review', 'question', 'routed', 'heard'));

-- migrate:down
ALTER TABLE task.chat_updates DISABLE TRIGGER chat_updates_append_only;
DELETE FROM task.chat_updates WHERE kind = 'heard';
ALTER TABLE task.chat_updates ENABLE TRIGGER chat_updates_append_only;
ALTER TABLE task.chat_updates DROP CONSTRAINT chat_updates_kind_check;
ALTER TABLE task.chat_updates ADD CONSTRAINT chat_updates_kind_check CHECK (kind IN
  ('member_done', 'member_failed', 'progress', 'decision', 'assumption', 'appended', 'reply', 'final',
   'failed', 'review', 'question', 'routed'));
ALTER TABLE task.task_runs DROP COLUMN hears;
