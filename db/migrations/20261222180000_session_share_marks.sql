-- migrate:up
-- 세션 공유 붙이기 F3 (docs/세션.md 11장): 앱에서 붙인 세션을 보고 고친 것.
--   misfit   그 질문에 안 맞은 회차 (성적에만 남고 고르기에는 쓰지 않는다)
--   withhold 이 세션을 사람의 AI 도구(memory 기기)에 보내지 않기. 모든 기기에 걸리고 그 하위 세션도 함께 막는다. Moda · 관리자 화면은 그대로
--   undo     withhold 되돌리기 (관리자가 웹에서만: 다시 밖으로 보내는 일이라)
-- 지금 막힌 세션은 세션마다 withhold · undo의 마지막 줄이 withhold인 것. 추가만 한다. withhold · undo는 백업 zip에 싣는다
CREATE TABLE session.share_marks (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  mark text NOT NULL CHECK (mark IN ('misfit', 'withhold', 'undo')),
  n integer CHECK (n > 0),
  plan_id uuid,
  device_id uuid,
  created_at timestamptz NOT NULL,
  CONSTRAINT share_marks_misfit CHECK (mark <> 'misfit' OR (n IS NOT NULL AND plan_id IS NOT NULL)),
  CONSTRAINT share_marks_whole CHECK (mark = 'misfit' OR n IS NULL),
  CONSTRAINT share_marks_who CHECK ((mark = 'undo') = (device_id IS NULL))
);
CREATE INDEX share_marks_session ON session.share_marks (space_id, session_id, created_at);
CREATE INDEX share_marks_plan ON session.share_marks (plan_id) WHERE mark = 'misfit';
CREATE INDEX plans_device ON session.plans (device_id, created_at) WHERE device_id IS NOT NULL;
CREATE TRIGGER share_marks_append_only BEFORE UPDATE OR DELETE ON session.share_marks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP INDEX session.plans_device;
DROP TABLE session.share_marks;
