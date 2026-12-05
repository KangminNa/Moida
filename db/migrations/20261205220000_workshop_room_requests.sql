-- migrate:up

-- 작업장 W3b (docs/작업장.md 14.2): 회원의 요청. 요청 권한(request) 이상인 회원이 작업에 요청을 남기고,
-- 관리자가 승인하면 그 작업에 묶인 Moda 에이전트 대화가 열린다 (chat_id, task.chats의 id라 외래키 없음).
-- 요청은 한 번만 정한다: pending → approved · rejected · withdrawn. 본문은 바꾸지 않고 지우지 않는다 (원칙 2)
CREATE TABLE workshop.room_requests (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  -- 요청한 회원 (account.members의 id, 모듈 사이라 외래키 없음)
  member_id uuid NOT NULL,
  -- 어느 판을 두고 하는 요청인지 (없으면 작업 전체)
  item_version_id uuid REFERENCES workshop.item_versions (id),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'rejected', 'withdrawn')),
  -- 관리자가 정하며 남긴 말 (회원에게도 보인다)
  note text CHECK (char_length(note) BETWEEN 1 AND 1000),
  chat_id uuid,
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_requests_decided CHECK ((state = 'pending') = (decided_at IS NULL)),
  CONSTRAINT room_requests_chat CHECK (chat_id IS NULL OR state = 'approved')
);
CREATE UNIQUE INDEX room_requests_once ON workshop.room_requests (member_id, request_id);
CREATE INDEX room_requests_room ON workshop.room_requests (room_id, created_at DESC);
CREATE INDEX room_requests_pending ON workshop.room_requests (space_id, created_at) WHERE state = 'pending';

CREATE FUNCTION workshop.room_requests_fixed() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.member_id IS DISTINCT FROM OLD.member_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR NEW.item_version_id IS DISTINCT FROM OLD.item_version_id
    OR (OLD.state <> 'pending' AND NEW.state IS DISTINCT FROM OLD.state)
    OR (OLD.chat_id IS NOT NULL AND NEW.chat_id IS DISTINCT FROM OLD.chat_id) THEN
    RAISE EXCEPTION '요청은 바꾸지 않아요 (정한 요청은 그대로 둬요)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER room_requests_fixed BEFORE UPDATE ON workshop.room_requests
  FOR EACH ROW EXECUTE FUNCTION workshop.room_requests_fixed();
CREATE TRIGGER room_requests_no_delete BEFORE DELETE ON workshop.room_requests
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE workshop.room_requests;
DROP FUNCTION workshop.room_requests_fixed();
