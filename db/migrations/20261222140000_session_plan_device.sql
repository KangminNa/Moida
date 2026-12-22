-- migrate:up
-- 세션 공유 붙이기 F1 (docs/세션.md 11장): 사람의 Claude Code · Codex 첫 질문에 앱이 붙인 계획도 남긴다.
-- Moda의 일이면 task_id, 사람의 도구면 부른 기기와 그 도구의 세션 "<도구>:<세션 id>". 둘 중 하나만
ALTER TABLE session.plans ALTER COLUMN task_id DROP NOT NULL;
ALTER TABLE session.plans ADD COLUMN device_id uuid;
ALTER TABLE session.plans ADD COLUMN client_session text
  CHECK (char_length(client_session) BETWEEN 1 AND 120);
ALTER TABLE session.plans ADD CONSTRAINT plans_who CHECK (
  (task_id IS NOT NULL AND device_id IS NULL AND client_session IS NULL)
  OR (task_id IS NULL AND chat_id IS NULL AND device_id IS NOT NULL AND client_session IS NOT NULL));
-- 사람의 도구에 붙인 회차는 계획(plan_id)으로 누구의 것인지 안다
ALTER TABLE session.uses ALTER COLUMN task_id DROP NOT NULL;
ALTER TABLE session.uses ADD CONSTRAINT uses_who CHECK (task_id IS NOT NULL OR plan_id IS NOT NULL);

-- migrate:down
ALTER TABLE session.uses DISABLE TRIGGER uses_append_only;
DELETE FROM session.uses WHERE task_id IS NULL;
ALTER TABLE session.uses ENABLE TRIGGER uses_append_only;
ALTER TABLE session.plans DISABLE TRIGGER plans_append_only;
DELETE FROM session.plans WHERE task_id IS NULL;
ALTER TABLE session.plans ENABLE TRIGGER plans_append_only;
ALTER TABLE session.uses DROP CONSTRAINT uses_who;
ALTER TABLE session.uses ALTER COLUMN task_id SET NOT NULL;
ALTER TABLE session.plans DROP CONSTRAINT plans_who;
ALTER TABLE session.plans DROP COLUMN client_session;
ALTER TABLE session.plans DROP COLUMN device_id;
ALTER TABLE session.plans ALTER COLUMN task_id SET NOT NULL;
