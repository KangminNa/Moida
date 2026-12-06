-- migrate:up

-- H 넘겨주기 (docs/작업장.md 18장): 작업의 결과물 판 하나를 같은 프로젝트의 다른 작업에 넘긴다.
-- 추가만 한다 (원칙 2): 잘못 넘겼으면 받은 쪽 기억이나 메모로 바로잡는다
CREATE TABLE workshop.handoffs (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  from_room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  to_room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  item_version_id uuid NOT NULL REFERENCES workshop.item_versions (id),
  note text CHECK (char_length(note) BETWEEN 1 AND 500),
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'agent')),
  -- 넘긴 에이전트 (task.agents의 id, 모듈 사이라 외래키 없음). 관리자면 비운다
  by_id uuid,
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT handoffs_self CHECK (from_room_id <> to_room_id),
  CONSTRAINT handoffs_once UNIQUE (item_version_id, to_room_id),
  CONSTRAINT handoffs_request UNIQUE (space_id, request_id)
);
-- 받은 것 · 보낸 것 (작업 화면 · 일의 지시문)
CREATE INDEX handoffs_to ON workshop.handoffs (to_room_id, created_at DESC);
CREATE INDEX handoffs_from ON workshop.handoffs (from_room_id, created_at DESC);
CREATE TRIGGER handoffs_append_only BEFORE UPDATE OR DELETE ON workshop.handoffs
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE workshop.handoffs;
