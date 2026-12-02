-- migrate:up
-- 골든 과제 (Moda 2 S4a, docs/운영.md 6장 · D10): 내가 실제로 맡긴 일 가운데 고른 것을 같은 지시로 k번 다시 돌려 pass^k(k번 모두 통과한 비율)를 잰다.
-- Moda가 한 번에 통과한 대화 회차에서 후보를 고르면(proposed, 능력 task_golden_propose) 관리자가 콘솔에서 한 번 고른다(active).
-- 돌린 일은 작업 표에 request_id golden:<과제>:<묶음>:<k>로, 채점(검토)은 …:review로 남아 따로 표를 두지 않는다
CREATE TABLE task.golden_tasks (
  id              uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id        uuid NOT NULL,
  source_task_id  uuid NOT NULL REFERENCES task.tasks(id),   -- 출처: 내가 맡긴 일 (한 번에 통과한 대화 회차)
  agent_id        uuid NOT NULL REFERENCES task.agents(id),  -- 다시 돌릴 에이전트 (출처 일의 담당)
  title           text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  instruction     text NOT NULL CHECK (char_length(instruction) BETWEEN 1 AND 20000),
  criteria        text[] NOT NULL CHECK (cardinality(criteria) BETWEEN 1 AND 8),  -- 채점의 완료 조건
  status          text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'active', 'retired')),
  note            text CHECK (char_length(note) <= 500),     -- Moda가 고른 까닭
  decided_at      timestamptz,
  version         int NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT golden_tasks_once UNIQUE (space_id, source_task_id)
);
CREATE INDEX golden_tasks_space_idx ON task.golden_tasks (space_id, status);

-- migrate:down
DROP TABLE task.golden_tasks;
