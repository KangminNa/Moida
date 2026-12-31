-- migrate:up
-- 자동화 1단계 "맡겨 두면 돈다" (2026-12-31, docs/허브.md 8r장).
-- 스케줄을 어느 컴퓨터에서 하는지와 그 컴퓨터가 꺼져 있을 때 얼마나 기다리는지.
-- target_hub_id는 hub.hubs의 id (모듈 사이라 값으로만). grace_minutes가 NULL이면 다음 차례 전까지 최대 24시간, 0이면 기다리지 않는다
ALTER TABLE task.schedules
  ADD COLUMN target_hub_id uuid,
  ADD COLUMN grace_minutes integer,
  ADD CONSTRAINT schedules_target_chat CHECK (target_hub_id IS NULL OR destination = 'chat'),
  ADD CONSTRAINT schedules_grace CHECK (grace_minutes BETWEEN 0 AND 1440);

-- 컴퓨터를 고른 대화에서 이미 만든 자동화는 그 컴퓨터에서 하던 것이다 (새것이 오면 도는 것은 앱이 켜고 끈다)
UPDATE task.schedules s SET target_hub_id = c.target_hub_id
FROM task.chats c
WHERE c.id = s.chat_id AND c.owner_id IS NULL AND s.destination = 'chat' AND s.flow_id IS NULL;

-- 스케줄이 한 번 돈 결과 (추가만). 한 차례에 여러 줄이 생길 수 있고 (멈춰 둠 → 끝남) 마지막 줄이 지금 결과다.
-- slot은 예정한 시각, task_id는 그 차례의 일 (건너뛰면 없다)
CREATE TABLE task.schedule_runs (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  schedule_id uuid NOT NULL,
  slot timestamptz NOT NULL,
  task_id uuid,
  outcome text NOT NULL CHECK (outcome IN ('done', 'nothing', 'held', 'skipped', 'failed')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at timestamptz NOT NULL
);
CREATE INDEX schedule_runs_recent ON task.schedule_runs (schedule_id, slot DESC, id DESC);
CREATE INDEX schedule_runs_task ON task.schedule_runs (task_id) WHERE task_id IS NOT NULL;
CREATE TRIGGER schedule_runs_append_only BEFORE UPDATE OR DELETE ON task.schedule_runs
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE task.schedule_runs;
ALTER TABLE task.schedules
  DROP CONSTRAINT schedules_grace,
  DROP CONSTRAINT schedules_target_chat,
  DROP COLUMN grace_minutes,
  DROP COLUMN target_hub_id;
