-- migrate:up
-- H3b 허브 올리기 · 내려받기 · 오래 도는 명령 (2026-12-17, docs/허브.md 8i장).
-- 파일 내용은 웹소켓이 아니라 HTTP(/api/hub/transfers)로 옮기고 platform.blobs에 둔다. 옮기기 한 줄 = 파일 하나.
--   up: 허브 → 서버 (스크립트의 files.send 단계가 올린다. Moda가 hub_file로 보고 hub_file_keep으로 파일 메뉴에 남긴다)
--   down: 서버 → 허브 (Moda가 파일 메뉴의 파일을 hub_file_offer로 고르고, 스크립트의 files.receive가 받는다)
-- 7일이 지나면 쓰지 못하고(expires_at), 파일 메뉴에 남기지 않은 내용은 청소가 지운다
CREATE TABLE hub.transfers (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 올린 스크립트 (up). down은 비운다 (스크립트보다 먼저 만든다)
  script_id uuid REFERENCES hub.scripts(id),
  direction text NOT NULL CHECK (direction IN ('up', 'down')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  mime text NOT NULL CHECK (char_length(mime) BETWEEN 1 AND 120),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  blob_hash text NOT NULL CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  -- down: Moda의 요청 id (같은 허브 · 같은 값이면 처음 것)
  request_id text CHECK (char_length(request_id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT transfers_request UNIQUE (hub_id, request_id),
  CONSTRAINT transfers_down_request CHECK (direction = 'up' OR request_id IS NOT NULL)
);
CREATE INDEX transfers_script ON hub.transfers (script_id) WHERE script_id IS NOT NULL;
-- 청소(BlobStore.sweep)가 "이 해시를 쓰는가"를 묻는다
CREATE INDEX transfers_blob ON hub.transfers (blob_hash);

-- 허브에서 도는 오래 도는 명령 (shell.start, H3b). 허브가 state로 알릴 때마다 통째로 바꾼다
-- [{ id, name, command, startedAt }] (웹 컴퓨터 화면의 멈추기 단추)
ALTER TABLE hub.hubs ADD COLUMN procs jsonb NOT NULL DEFAULT '[]';

-- migrate:down
ALTER TABLE hub.hubs DROP COLUMN procs;
DROP TABLE hub.transfers;
