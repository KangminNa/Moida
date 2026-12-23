-- migrate:up
-- O5b 남의 컴퓨터를 허락받아 쓰기 (2026-12-23, docs/팀.md 7장). 컴퓨터의 주인이 팀 사람 하나에게
-- 손 × 대상 × 읽기 · 쓰기를 기한과 함께 허락한다. 주인이 Moda에게 준 권한(hub.grants)을 넘지 못하고, 둘 다 있어야 한다
CREATE TABLE hub.shares (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 허락받은 사람. hubs.owner_id와 같은 값이라 비어 있으면 관리자
  person_id uuid,
  hand text NOT NULL,
  target text NOT NULL,
  mode text NOT NULL,
  -- 비어 있으면 거둘 때까지. 셸은 늘 기한이 있다
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT shares_hand CHECK (hand IN ('files', 'shell', 'desktop')),
  CONSTRAINT shares_mode CHECK (mode IN ('read', 'write')),
  CONSTRAINT shares_target CHECK (length(target) <= 500),
  CONSTRAINT shares_shell_term CHECK (hand <> 'shell' OR expires_at IS NOT NULL),
  CONSTRAINT shares_term CHECK (expires_at IS NULL OR expires_at > created_at)
);
CREATE UNIQUE INDEX shares_live ON hub.shares (hub_id, person_id, hand, target) NULLS NOT DISTINCT
  WHERE revoked_at IS NULL;
CREATE INDEX shares_person ON hub.shares (space_id, person_id) WHERE revoked_at IS NULL;

-- 허락 요청 (O5b-2). draft는 Moda가 필요하다고 알린 것이고 사람이 눌러야 asked가 되어 컴퓨터의 주인에게 간다
CREATE TABLE hub.share_requests (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 요청하는 사람 (비어 있으면 관리자)
  person_id uuid,
  -- 막힌 대화 (task의 chats, 모듈 사이라 외래키 없음). 웹에서 바로 요청했으면 비어 있다
  chat_id uuid,
  hand text NOT NULL,
  target text NOT NULL,
  mode text NOT NULL,
  term text NOT NULL,
  reason text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT share_requests_hand CHECK (hand IN ('files', 'shell', 'desktop')),
  CONSTRAINT share_requests_mode CHECK (mode IN ('read', 'write')),
  CONSTRAINT share_requests_term CHECK (term IN ('hour', 'today', 'open')),
  CONSTRAINT share_requests_status CHECK (status IN ('draft', 'asked', 'allowed', 'denied', 'closed')),
  CONSTRAINT share_requests_target CHECK (length(target) <= 500),
  CONSTRAINT share_requests_reason CHECK (length(reason) <= 300),
  CONSTRAINT share_requests_shell_term CHECK (hand <> 'shell' OR term <> 'open')
);
CREATE UNIQUE INDEX share_requests_open ON hub.share_requests (hub_id, person_id, hand, target)
  NULLS NOT DISTINCT WHERE status IN ('draft', 'asked');
CREATE INDEX share_requests_chat ON hub.share_requests (chat_id) WHERE chat_id IS NOT NULL;

-- 남이 시킨 스크립트: 시킨 사람 (비어 있으면 관리자). guest가 아니면 컴퓨터의 주인이 시킨 것
ALTER TABLE hub.scripts ADD COLUMN guest boolean NOT NULL DEFAULT false;
ALTER TABLE hub.scripts ADD COLUMN asked_by uuid;
ALTER TABLE hub.scripts ADD CONSTRAINT scripts_asked_by CHECK (guest OR asked_by IS NULL);

-- migrate:down
ALTER TABLE hub.scripts DROP CONSTRAINT scripts_asked_by, DROP COLUMN asked_by, DROP COLUMN guest;
DROP TABLE hub.share_requests;
DROP TABLE hub.shares;
