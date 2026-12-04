-- migrate:up

-- 설정 견주기에 도구 설명을 더한다 (docs/운영.md 13.6 P7 마무리): candidate는 "<도구>@<버전>"(mcp.tool_texts의 콘솔 판),
-- 지시문 틀처럼 에이전트 없이 공간 전체의 글을 견준다 (반영하면 그 판을 쓰는 판으로 옮긴다)
ALTER TABLE task.config_trials DROP CONSTRAINT config_trials_kind_check;
ALTER TABLE task.config_trials ADD CONSTRAINT config_trials_kind_check
  CHECK (kind IN ('engine', 'model', 'connector', 'prompt', 'tool_text'));
ALTER TABLE task.config_trials DROP CONSTRAINT config_trials_agent;
ALTER TABLE task.config_trials ADD CONSTRAINT config_trials_agent
  CHECK ((kind IN ('prompt', 'tool_text')) = (agent_id IS NULL));

-- migrate:down
DELETE FROM task.config_trials WHERE kind = 'tool_text';
ALTER TABLE task.config_trials DROP CONSTRAINT config_trials_agent;
ALTER TABLE task.config_trials ADD CONSTRAINT config_trials_agent CHECK ((kind = 'prompt') = (agent_id IS NULL));
ALTER TABLE task.config_trials DROP CONSTRAINT config_trials_kind_check;
ALTER TABLE task.config_trials ADD CONSTRAINT config_trials_kind_check
  CHECK (kind IN ('engine', 'model', 'connector', 'prompt'));
