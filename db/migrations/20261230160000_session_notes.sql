-- migrate:up
-- 지난 세션의 결론 (2026-12-30, docs/세션.md 13장).
-- 세션이 조용해지면 서버 러너의 빠른 모델이 무엇을 정하고 만들고 지우고 남겼는지 한 번에 8줄까지 뽑는다.
-- 지난 세션을 고를 때(카드)와 답할 때(묶음) 원래 대화와 함께 보인다. 요약만 보고 답하지 않는다.
-- 글은 고치지 않는다: 사람이 고치면 앞줄을 끄고(replaced_by) 새 줄을 만든다
CREATE TABLE session.notes (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  -- 근거 회차. 사람 말이 짧은 승인("진행")이면 승인한 제안이 있는 앞 회차부터(from_n) 함께 근거다
  from_n integer NOT NULL CHECK (from_n > 0),
  n integer NOT NULL,
  -- 정함 · 만듦 · 지움(없애거나 바꿈) · 남음
  kind text NOT NULL CHECK (kind IN ('decided', 'made', 'removed', 'left')),
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 300),
  state text NOT NULL CHECK (state IN ('active', 'off')),
  written_by text NOT NULL CHECK (written_by IN ('ai', 'person')),
  closed_by text CHECK (closed_by IN ('ai', 'person')),
  replaced_by uuid REFERENCES session.notes(id),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT notes_span CHECK (n >= from_n),
  CONSTRAINT notes_closed CHECK ((state = 'off') = (closed_by IS NOT NULL)),
  CONSTRAINT notes_replaced CHECK (replaced_by IS NULL OR state = 'off')
);
CREATE INDEX notes_session ON session.notes (session_id, n) WHERE state = 'active';
CREATE INDEX notes_replaced_by ON session.notes (replaced_by) WHERE replaced_by IS NOT NULL;

CREATE FUNCTION session.notes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.note <> OLD.note OR NEW.kind <> OLD.kind OR NEW.space_id <> OLD.space_id
     OR NEW.session_id <> OLD.session_id OR NEW.n <> OLD.n OR NEW.from_n <> OLD.from_n
     OR NEW.written_by <> OLD.written_by THEN
    RAISE EXCEPTION '결론의 글 · 근거는 고치지 않아요. 새 줄을 만들어요';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notes_keep_text BEFORE UPDATE ON session.notes
  FOR EACH ROW EXECUTE FUNCTION session.notes_guard();
CREATE TRIGGER notes_keep BEFORE DELETE ON session.notes
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 결론을 뽑으려고 세션을 어디까지 읽었나. id는 세션의 id다 (rule_reads와 같은 모양)
CREATE TABLE session.note_reads (
  id uuid PRIMARY KEY REFERENCES session.sessions(id),
  space_id uuid NOT NULL,
  -- 이 회차까지 읽었다
  to_n integer NOT NULL CHECK (to_n >= 0),
  state text NOT NULL CHECK (state IN ('taken', 'done')),
  -- 꺼낼 때 모델에게 준 것: { toN, notes: [있던 결론 id] }
  given jsonb,
  tries integer NOT NULL DEFAULT 0,
  -- 모델에게 물은 마지막 때 (하루 수를 센다)
  asked_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT note_reads_given CHECK ((state = 'taken') = (given IS NOT NULL))
);
CREATE UNIQUE INDEX note_reads_taken ON session.note_reads (space_id) WHERE state = 'taken';
CREATE INDEX note_reads_asked ON session.note_reads (space_id, asked_at);

-- migrate:down
DROP TABLE session.note_reads;
DROP TABLE session.notes;
DROP FUNCTION session.notes_guard();
