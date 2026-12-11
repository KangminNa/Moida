-- migrate:up
-- 끝까지 모드 (2026-12-11, docs/운영.md 13.6): 프로젝트에 목표와 끝 조건을 걸면 Moda가 사람 없이 회차를 이어 돈다.
-- 끝은 AI가 정하지 않고 서버가 조건을 매 회차 따져서 정한다. 프로젝트마다 도는 것은 하나
CREATE TABLE task.project_runs (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES task.projects(id),
  chat_id uuid NOT NULL REFERENCES task.chats(id),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 200),
  goal text NOT NULL CHECK (char_length(goal) BETWEEN 1 AND 4000),
  done jsonb NOT NULL CHECK (jsonb_typeof(done) = 'array'),
  budget jsonb NOT NULL CHECK (jsonb_typeof(budget) = 'object'),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'waiting_human', 'passed', 'stopped')),
  stop_reason text CHECK (stop_reason IN ('budget_hours', 'budget_turns', 'stall', 'human')),
  turns integer NOT NULL DEFAULT 0 CHECK (turns >= 0),
  best_passed integer NOT NULL DEFAULT 0 CHECK (best_passed >= 0),
  stalled integer NOT NULL DEFAULT 0 CHECK (stalled >= 0),
  version integer NOT NULL DEFAULT 1,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_runs_request UNIQUE (space_id, request_id),
  CONSTRAINT project_runs_stopped CHECK ((status = 'stopped') = (stop_reason IS NOT NULL))
);
CREATE UNIQUE INDEX project_runs_one_open ON task.project_runs (project_id)
  WHERE status IN ('running', 'waiting_human');
-- 회차가 가라앉을 때마다 대화로 도는 것을 찾는다 (ChatResultService → ProjectRunLoop)
CREATE INDEX project_runs_chat ON task.project_runs (chat_id);

-- 회차마다 서버가 끝 조건을 따진 기록 (추가만, 원칙 2)
CREATE TABLE task.project_run_checks (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES task.project_runs(id),
  turn integer NOT NULL CHECK (turn > 0),
  results jsonb NOT NULL CHECK (jsonb_typeof(results) = 'array'),
  passed integer NOT NULL CHECK (passed >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_run_checks_turn UNIQUE (run_id, turn)
);
CREATE TRIGGER project_run_checks_append_only BEFORE DELETE OR UPDATE ON task.project_run_checks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE task.project_run_checks;
DROP TABLE task.project_runs;
