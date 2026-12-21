-- migrate:up
-- context 계획 C4a (docs/세션.md 10장): 사람이 대화의 계획 칩에서 고친 것. 빼기(drop) · 늘 넣기(pin) · 되돌리기(undo).
-- 대화 하나에만 걸리고 다음 말의 계획부터 쓴다. n이 없으면 세션 전체. 지금 걸린 것은 (대화, 세션, n)마다 마지막 줄이다(undo면 없음).
-- 배우기(C3c)는 이 줄을 읽을 때 센다. 사실의 기록이라 추가만 한다. 백업 zip에 싣지 않는다 (uses · plans와 같다)
CREATE TABLE session.plan_marks (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  n integer CHECK (n IS NULL OR n > 0),
  mark text NOT NULL CHECK (mark IN ('drop', 'pin', 'undo')),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX plan_marks_request ON session.plan_marks (space_id, request_id);
CREATE INDEX plan_marks_chat ON session.plan_marks (space_id, chat_id, created_at);
CREATE INDEX plan_marks_session ON session.plan_marks (space_id, session_id);
CREATE TRIGGER plan_marks_append_only BEFORE UPDATE OR DELETE ON session.plan_marks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE session.plan_marks;
