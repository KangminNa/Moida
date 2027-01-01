-- migrate:up
-- 사람이 더한 사이트 (2027-01-01, docs/MCP.md 13장). 이름과 주소만 둔다.
-- 로그인 · 화면의 글 · 눌러 본 메뉴는 그 컴퓨터의 Chrome과 앱에만 있다
CREATE TABLE hub.sites (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  url text NOT NULL CHECK (url ~ '^https?://' AND char_length(url) <= 300),
  -- 그 사이트의 호스트 (포트까지). 배운 읽기 API · 새것 확인과 같은 말
  site text NOT NULL CHECK (char_length(site) BETWEEN 1 AND 253),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX sites_site ON hub.sites (hub_id, site) WHERE removed_at IS NULL;

-- migrate:down
DROP TABLE hub.sites;
