-- migrate:up
-- context 계획 C4b (docs/세션.md 10장): 지난 세션 묶음의 글자 예산. 일 종류마다 마지막 줄이 지금 값이고 없으면 기본값이다.
-- 관리자가 계획 성적 카드에서 고른다. 언제 바꿨는지가 성적과 함께 보여야 해서 추가만 한다. 백업 zip에 싣지 않는다
CREATE TABLE session.plan_budgets (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('chat', 'code', 'browser')),
  budget integer NOT NULL CHECK (budget BETWEEN 500 AND 8000),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX plan_budgets_request ON session.plan_budgets (space_id, request_id);
CREATE INDEX plan_budgets_kind ON session.plan_budgets (space_id, kind, created_at DESC);
CREATE TRIGGER plan_budgets_append_only BEFORE UPDATE OR DELETE ON session.plan_budgets
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE session.plan_budgets;
