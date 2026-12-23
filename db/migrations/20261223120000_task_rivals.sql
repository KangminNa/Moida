-- migrate:up
-- 둘에게 맡기고 고르기 O4b (docs/허브.md 5t): 회차가 사람의 고르기를 기다린다 (pick). 후보는 그 회차의 하위 작업이고 칸을 더하지 않는다
ALTER TABLE task.tasks DROP CONSTRAINT tasks_wait_reason_check;
ALTER TABLE task.tasks ADD CONSTRAINT tasks_wait_reason_check
  CHECK (wait_reason IN ('approval', 'subtasks', 'lead', 'paused', 'pick'));
-- closing 고르지 않은 사본을 앱이 커밋하고 치우기를 기다림 · passed 고르지 않음 (폴더는 치우고 브랜치는 남음)
ALTER TABLE hub.workspaces DROP CONSTRAINT workspaces_merge_check;
ALTER TABLE hub.workspaces ADD CONSTRAINT workspaces_merge_check
  CHECK (merge IN ('waiting', 'checking', 'merged', 'conflict', 'none', 'left', 'failed', 'closing', 'passed'));

-- migrate:down
UPDATE hub.workspaces SET merge = 'left' WHERE merge IN ('closing', 'passed');
ALTER TABLE hub.workspaces DROP CONSTRAINT workspaces_merge_check;
ALTER TABLE hub.workspaces ADD CONSTRAINT workspaces_merge_check
  CHECK (merge IN ('waiting', 'checking', 'merged', 'conflict', 'none', 'left', 'failed'));
UPDATE task.tasks SET status = 'cancelled', wait_reason = NULL, wait_until = NULL WHERE wait_reason = 'pick';
ALTER TABLE task.tasks DROP CONSTRAINT tasks_wait_reason_check;
ALTER TABLE task.tasks ADD CONSTRAINT tasks_wait_reason_check
  CHECK (wait_reason IN ('approval', 'subtasks', 'lead', 'paused'));
