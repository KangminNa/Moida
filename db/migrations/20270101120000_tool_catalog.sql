-- migrate:up
-- 공식 MCP 레지스트리의 사본 (2027-01-01, docs/MCP.md 13장). 하루에 한 번 바뀐 것만 받는다.
-- 바로 붙일 수 있는 것만 둔다: 최신 버전이 살아 있고 원격(https) 주소가 있는 서버.
-- 우리가 만든 정보가 아니라 사본이라 레지스트리에서 사라지면 줄도 지운다. 공간마다 다르지 않아 space_id가 없다
CREATE TABLE task.tool_catalog (
  -- 레지스트리의 이름 (com.example/server)
  name text PRIMARY KEY CHECK (char_length(name) BETWEEN 1 AND 200),
  title text NOT NULL,
  description text NOT NULL,
  url text NOT NULL CHECK (url LIKE 'https://%'),
  transport text NOT NULL CHECK (transport IN ('streamable-http', 'sse')),
  -- 주소에 실어야 하는 머리글의 이름
  headers text[] NOT NULL DEFAULT '{}',
  publisher text NOT NULL,
  -- 레지스트리가 확인한 게시자 도메인. GitHub 계정으로 올린 것은 없다
  domain text,
  seen_at timestamptz NOT NULL
);

-- 어디까지 받았나 (한 줄)
CREATE TABLE task.tool_catalog_syncs (
  id text PRIMARY KEY CHECK (id = 'registry'),
  -- 다음에 받을 때. 받는 중이면 지금
  next_at timestamptz NOT NULL,
  -- 받는 중인 차례: 시작한 때 · 이때부터 바뀐 것만(없으면 전부) · 다음 쪽
  started_at timestamptz,
  since timestamptz,
  cursor text,
  -- 끝까지 받은 마지막 차례의 시작 · 전부 받은 마지막 차례의 시작
  synced_at timestamptz,
  full_at timestamptz,
  error text,
  version integer NOT NULL DEFAULT 1
);

-- migrate:down
DROP TABLE task.tool_catalog_syncs;
DROP TABLE task.tool_catalog;
