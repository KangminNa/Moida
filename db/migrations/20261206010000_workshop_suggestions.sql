-- migrate:up

-- 작업장 W3e-1 (docs/작업장.md 14.5): AI 제안 층. AI(에이전트 · 회원의 AI)가 이미 있는 글에 room_put을 부르면 판 대신
-- 제안 한 줄이 생긴다. 편집기가 지금 초안과 문단 단위로 견주고 사람이 문단마다 받거나 버린다. 받은 것만 초안에 들어간다.
-- 글(body)은 고치지 않고 줄은 지우지 않는다 (원칙 2). 닫을 때 받은 · 버린 문단 수를 적는다
CREATE TABLE workshop.suggestions (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  item_id uuid NOT NULL REFERENCES workshop.items (id),
  -- AI가 읽고 출발한 판 번호
  base_n integer NOT NULL CHECK (base_n >= 1),
  body text NOT NULL CHECK (char_length(body) <= 200000),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  by_kind text NOT NULL CHECK (by_kind IN ('agent', 'member')),
  by_id uuid,
  -- 회원의 AI(W3d)면 own_ai
  engine text CHECK (char_length(engine) <= 40),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')),
  accepted integer NOT NULL DEFAULT 0 CHECK (accepted >= 0),
  dropped integer NOT NULL DEFAULT 0 CHECK (dropped >= 0),
  closed_at timestamptz,
  closed_by_kind text CHECK (closed_by_kind IN ('owner', 'member')),
  closed_by_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT suggestions_closed CHECK ((state = 'closed') = (closed_at IS NOT NULL)),
  CONSTRAINT suggestions_closed_by CHECK ((closed_at IS NULL) = (closed_by_kind IS NULL))
);
-- 글마다 열린 제안 (편집기 옆 칸 · 10개 한도)
CREATE INDEX suggestions_open ON workshop.suggestions (item_id, created_at) WHERE state = 'open';

CREATE FUNCTION workshop.suggestions_fixed() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.item_id IS DISTINCT FROM OLD.item_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR NEW.base_n IS DISTINCT FROM OLD.base_n OR NEW.by_kind IS DISTINCT FROM OLD.by_kind
    OR NEW.by_id IS DISTINCT FROM OLD.by_id OR OLD.state = 'closed' THEN
    RAISE EXCEPTION '제안은 바꾸지 않아요 (닫기만 해요)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER suggestions_fixed BEFORE UPDATE ON workshop.suggestions
  FOR EACH ROW EXECUTE FUNCTION workshop.suggestions_fixed();
CREATE TRIGGER suggestions_no_delete BEFORE DELETE ON workshop.suggestions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE workshop.suggestions;
DROP FUNCTION workshop.suggestions_fixed();
