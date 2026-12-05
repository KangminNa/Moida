-- migrate:up

-- 작업장 W3a (docs/작업장.md 14.1): 작업 기억(브리프). 작업마다 줄로 쌓는다:
-- 목표 · 결정과 까닭 · 버린 안 · 피드백 경향 · 열린 질문 · 다음 할 일. 바뀐 사실은 옛 줄을 끝내고 새 줄을 쓴다 (원칙 2).
-- 에이전트는 자기 줄만 끝내고, 관리자 줄에는 끝낼 것 제안(proposed_end)만 남긴다 (원칙 3)
CREATE TABLE workshop.brief_lines (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  section text NOT NULL CHECK (section IN ('goal', 'decision', 'rejected', 'feedback', 'question', 'next')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'agent')),
  by_id uuid,
  -- 쓴 에이전트의 일 (task.tasks의 id, 모듈 사이라 외래키 없음)
  task_id uuid,
  ended_at timestamptz,
  ended_by text CHECK (ended_by IN ('owner', 'agent')),
  -- 에이전트가 관리자 줄에 남긴 끝낼 것 제안의 까닭 (관리자가 받아들이면 끝내고, 버리면 지운다)
  proposed_end text CHECK (char_length(proposed_end) BETWEEN 1 AND 300),
  proposed_by uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT brief_lines_ended CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CONSTRAINT brief_lines_proposal CHECK (proposed_end IS NULL OR (by_kind = 'owner' AND ended_at IS NULL))
);
-- 작업의 살아 있는 줄 (지시문 · 기억 탭), 최근에 끝낸 줄
CREATE INDEX brief_lines_room ON workshop.brief_lines (room_id, created_at) WHERE ended_at IS NULL;
CREATE INDEX brief_lines_ended ON workshop.brief_lines (room_id, ended_at DESC) WHERE ended_at IS NOT NULL;

CREATE FUNCTION workshop.brief_lines_fixed() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.section IS DISTINCT FROM OLD.section
    OR NEW.by_kind IS DISTINCT FROM OLD.by_kind OR NEW.by_id IS DISTINCT FROM OLD.by_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at) THEN
    RAISE EXCEPTION '기억의 줄은 바꾸지 않아요 (옛 줄을 끝내고 새 줄을 써요)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER brief_lines_fixed BEFORE UPDATE ON workshop.brief_lines
  FOR EACH ROW EXECUTE FUNCTION workshop.brief_lines_fixed();
CREATE TRIGGER brief_lines_no_delete BEFORE DELETE ON workshop.brief_lines
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE workshop.brief_lines;
DROP FUNCTION workshop.brief_lines_fixed();
