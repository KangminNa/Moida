-- migrate:up
-- context 계획 C2 (docs/세션.md 10장): 러너가 본 작업 앞에서 부른 session_plan이 무엇을 골랐는지(plans)와
-- Moda가 실제로 무엇을 보았는지(uses: 지시문에 붙인 회차 · session_read로 읽은 줄 범위). 둘 다 사실의 기록이라 추가만 한다.
-- 세션 사이의 관계는 표에 두지 않고 읽을 때 이 기록과 회차의 대상(IDF)에서 셈한다
CREATE TABLE session.plans (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  task_id uuid NOT NULL,
  chat_id uuid,
  request text NOT NULL CHECK (char_length(request) BETWEEN 1 AND 500),
  signals jsonb NOT NULL,
  picks jsonb NOT NULL CHECK (jsonb_typeof(picks) = 'array' AND jsonb_array_length(picks) <= 20),
  ms integer NOT NULL CHECK (ms >= 0),
  created_at timestamptz NOT NULL
);
CREATE INDEX plans_chat ON session.plans (space_id, chat_id, created_at);
CREATE TRIGGER plans_append_only BEFORE UPDATE OR DELETE ON session.plans
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

CREATE TABLE session.uses (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  plan_id uuid REFERENCES session.plans(id),
  task_id uuid NOT NULL,
  chat_id uuid,
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  seq_from integer NOT NULL CHECK (seq_from > 0),
  seq_to integer NOT NULL CHECK (seq_to >= seq_from),
  via text NOT NULL CHECK (via IN ('prompt', 'read')),
  at timestamptz NOT NULL
);
CREATE INDEX uses_chat ON session.uses (space_id, chat_id, at);
CREATE INDEX uses_session ON session.uses (space_id, session_id);
CREATE TRIGGER uses_append_only BEFORE UPDATE OR DELETE ON session.uses
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE session.uses;
DROP TABLE session.plans;
