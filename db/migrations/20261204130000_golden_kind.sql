-- migrate:up

-- 골든 과제의 유형 (docs/운영.md 13.5 P6): 기획 · 디자인 · 개발 · 글 · 리서치 · 그 밖. 유형마다 고른 과제의 한도를 두고
-- 성적(pass^k)을 유형별로 본다. 후보를 올릴 때 출처 일(대화 회차)이 맡긴 역할 에이전트로 정하고, 관리자가 바꿀 수 있다.
ALTER TABLE task.golden_tasks ADD COLUMN kind text DEFAULT 'other' NOT NULL
  CONSTRAINT golden_tasks_kind_check CHECK (kind = ANY (ARRAY['plan', 'design', 'build', 'write', 'research', 'other']));

-- 있던 과제: 출처 회차가 가장 많이 맡긴 역할로 (GoldenKinds.ROLES와 같은 표)
UPDATE task.golden_tasks g SET kind = CASE (
    SELECT a.preset FROM task.tasks s JOIN task.agents a ON a.id = s.agent_id
    WHERE s.parent_id = g.source_task_id AND a.preset IS NOT NULL
    GROUP BY a.preset ORDER BY count(*) DESC, a.preset LIMIT 1)
  WHEN 'planner' THEN 'plan' WHEN 'architect' THEN 'plan'
  WHEN 'designer' THEN 'design'
  WHEN 'developer' THEN 'build' WHEN 'tester' THEN 'build' WHEN 'code-reviewer' THEN 'build'
  WHEN 'writer' THEN 'write'
  WHEN 'researcher' THEN 'research' WHEN 'browser' THEN 'research'
  ELSE 'other' END;

CREATE INDEX golden_tasks_kind ON task.golden_tasks (space_id, kind) WHERE status = 'active';

-- migrate:down
DROP INDEX task.golden_tasks_kind;
ALTER TABLE task.golden_tasks DROP COLUMN kind;
