-- migrate:up

-- 회차에 연 작업 카드 (2026-12-07): Moda 에이전트가 대화의 일에서 연 작업이 그 회차에 보이게 연 일을 적는다.
-- 값만 (task 모듈의 표라 외래키 없음, 작업 기록을 지워도 작업은 남는다). 관리자가 연 작업은 null
ALTER TABLE workshop.rooms ADD COLUMN opened_task_id uuid;
CREATE INDEX rooms_opened_task ON workshop.rooms (space_id, opened_task_id)
  WHERE opened_task_id IS NOT NULL;

-- migrate:down

DROP INDEX workshop.rooms_opened_task;
ALTER TABLE workshop.rooms DROP COLUMN opened_task_id;
