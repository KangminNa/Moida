-- migrate:up
-- 다른 세션에서 끝난 "남음" 끄기 (2027-01-01, docs/세션.md 13c장).
-- 세션이 조용해지고 결론까지 뽑히면, 그보다 먼저 적힌 남은 일이 그 세션에서 끝났는지 빠른 모델에게 묻는다.
-- 지우지 않는다: 어느 세션 몇 회차에서 어떻게 끝났는지 적고 끈다. 사람이 다시 켜면 AI는 다시 끄지 못한다
ALTER TABLE session.notes
  ADD COLUMN ended_session_id uuid REFERENCES session.sessions(id),
  ADD COLUMN ended_n integer CHECK (ended_n > 0),
  -- 끝남 · 없앰(그만뒀거나 다른 것으로 바꿈)
  ADD COLUMN ended_how text CHECK (ended_how IN ('done', 'gone')),
  -- 꺼진 줄을 사람이 다시 켠 때
  ADD COLUMN kept_at timestamptz,
  ADD CONSTRAINT notes_ended CHECK (
    (ended_session_id IS NULL) = (ended_n IS NULL)
    AND (ended_session_id IS NULL) = (ended_how IS NULL)
    AND (ended_session_id IS NULL OR (kind = 'left' AND closed_by IS NOT DISTINCT FROM 'ai')));
CREATE INDEX notes_left ON session.notes (space_id) WHERE kind = 'left' AND state = 'active';
CREATE INDEX notes_ended_session ON session.notes (ended_session_id) WHERE ended_session_id IS NOT NULL;

-- 남은 일과 견주려고 세션을 어디까지 읽었나. id는 세션의 id다 (note_reads와 같은 모양)
CREATE TABLE session.left_reads (
  id uuid PRIMARY KEY REFERENCES session.sessions(id),
  space_id uuid NOT NULL,
  -- 이 회차까지 읽었다
  to_n integer NOT NULL CHECK (to_n >= 0),
  state text NOT NULL CHECK (state IN ('taken', 'done')),
  -- 꺼낼 때 모델에게 준 것: { toN, left: [{ id, at }] }
  given jsonb,
  tries integer NOT NULL DEFAULT 0,
  -- 모델에게 물은 마지막 때 (하루 수를 센다)
  asked_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT left_reads_given CHECK ((state = 'taken') = (given IS NOT NULL))
);
CREATE UNIQUE INDEX left_reads_taken ON session.left_reads (space_id) WHERE state = 'taken';
CREATE INDEX left_reads_asked ON session.left_reads (space_id, asked_at);

-- migrate:down
DROP TABLE session.left_reads;
DROP INDEX session.notes_ended_session;
DROP INDEX session.notes_left;
ALTER TABLE session.notes
  DROP CONSTRAINT notes_ended,
  DROP COLUMN ended_session_id,
  DROP COLUMN ended_n,
  DROP COLUMN ended_how,
  DROP COLUMN kept_at;
