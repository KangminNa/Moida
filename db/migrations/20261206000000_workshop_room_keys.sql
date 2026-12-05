-- migrate:up

-- 작업장 W3d (docs/작업장.md 14.4): 참여자의 AI 토큰. 편집 권한 이상인 회원이 자기 AI(자기 구독)를 작업 하나에만 열린
-- 토큰으로 MCP에 붙인다. 원문은 만든 순간의 응답에 한 번, 여기에는 sha256만. 지우지 않고 끊는다 (revoked_at)
CREATE TABLE workshop.room_keys (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  -- 토큰을 만든 회원 (account.members의 id, 모듈 사이라 외래키 없음)
  member_id uuid NOT NULL,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  token_hash text NOT NULL CHECK (char_length(token_hash) = 64),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  -- 끊은 쪽 (회원 본인 · 관리자)
  revoked_by text CHECK (revoked_by IN ('member', 'owner')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_keys_revoked CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX room_keys_token ON workshop.room_keys (token_hash);
CREATE UNIQUE INDEX room_keys_once ON workshop.room_keys (member_id, request_id);
CREATE INDEX room_keys_room ON workshop.room_keys (room_id, member_id) WHERE revoked_at IS NULL;

-- migrate:down
DROP TABLE workshop.room_keys;
