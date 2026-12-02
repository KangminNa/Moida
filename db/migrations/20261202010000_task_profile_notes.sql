-- migrate:up
-- 나에 대한 기록 (Moida 2 S4b, docs/운영.md 7장): 나 · 회사 · 일하는 방식 세 블록의 한 줄 사실.
-- 모든 에이전트의 일에 실린다 (끝내지 않은 줄만). 관리자가 쓴 줄은 확정(stated), AI가 짐작한 줄은 추정(inferred).
-- 원칙 2: 글 · 블록은 고치지 않는다 (트리거). 바뀐 사실은 옛 줄을 끝내고(ended_at) 새 줄을 쓴다 (언제부터 바뀌었는지 남는다).
-- 관리자가 지우라고 한 줄만 완전히 지운다 (원칙 2의 예외, 2026-12-02 D8 · 운영.md 7장)
CREATE TABLE task.profile_notes (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id    uuid NOT NULL,
  block       text NOT NULL CHECK (block IN ('me', 'company', 'work')),
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  certainty   text NOT NULL CHECK (certainty IN ('stated', 'inferred')),
  written_by  text NOT NULL CHECK (written_by IN ('owner', 'ai')),
  source      text CHECK (char_length(source) BETWEEN 1 AND 300),     -- 출처 (대화 · 작업 · 결재)
  approval_id uuid REFERENCES task.approvals(id),                     -- AI의 제안을 승인한 결재 (관리자가 바로 쓰면 null)
  ended_at    timestamptz,                                            -- 끝낸 때 (유효 끝)
  ended_by    text CHECK (ended_by IN ('owner', 'ai')),
  version     int NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profile_notes_ended CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CONSTRAINT profile_notes_owner_stated CHECK (written_by = 'ai' OR certainty = 'stated')
);
CREATE INDEX profile_notes_live_idx ON task.profile_notes (space_id, block, created_at) WHERE ended_at IS NULL;

CREATE FUNCTION task.profile_notes_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.block IS DISTINCT FROM OLD.block
    OR NEW.certainty IS DISTINCT FROM OLD.certainty OR NEW.written_by IS DISTINCT FROM OLD.written_by
    OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION '기록의 글 · 블록은 바꾸지 않아요 (옛 줄을 끝내고 새 줄을 써요)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER profile_notes_fixed
  BEFORE UPDATE ON task.profile_notes
  FOR EACH ROW EXECUTE FUNCTION task.profile_notes_fixed();

-- migrate:down
DROP TABLE task.profile_notes;
DROP FUNCTION task.profile_notes_fixed();
