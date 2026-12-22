-- migrate:up
-- context 계획 C5a (docs/세션.md 10장): 지난 세션을 고르는 방법. model이면 빠른 모델이 카드를 보고, score면 점수로만.
-- 지금 값은 공간마다 마지막 줄이고 없으면 model이다. 언제 바꿨는지가 성적과 함께 보여야 해서 추가만 한다. 백업 zip에 싣지 않는다
CREATE TABLE session.plan_prefs (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  choose text NOT NULL CHECK (choose IN ('model', 'score')),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX plan_prefs_request ON session.plan_prefs (space_id, request_id);
CREATE INDEX plan_prefs_space ON session.plan_prefs (space_id, created_at DESC);
CREATE TRIGGER plan_prefs_append_only BEFORE UPDATE OR DELETE ON session.plan_prefs
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE session.plan_prefs;
