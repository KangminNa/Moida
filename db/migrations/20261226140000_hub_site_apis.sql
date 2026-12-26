-- migrate:up
-- 사이트의 읽기 API (2026-12-26, docs/허브.md 8o장). 그 컴퓨터의 앱이 배우고 사람이 허락한 것만 받아 둔다.
-- 배우고 부르는 곳은 앱이다. 여기에는 주소 모양 · 넣는 값의 이름 · 답의 칸 이름만 있고 쿠키 · 토큰 · 읽은 글은 없다
CREATE TABLE hub.site_apis (
  -- 앱이 정한 id. 같은 이름을 다시 배우면 같은 id다
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 그 사이트의 호스트 (포트까지)
  site text NOT NULL CHECK (char_length(site) BETWEEN 1 AND 253),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  what text NOT NULL CHECK (char_length(what) BETWEEN 1 AND 120),
  -- { method, origin, path, body, slots, fields } (apps/hub/protocol.v1.json의 sitePlan)
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object' AND plan->>'method' IN ('GET', 'POST')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- 사람이 앱에서 지웠다
  removed_at timestamptz,
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX site_apis_name ON hub.site_apis (hub_id, site, name) WHERE removed_at IS NULL;

-- migrate:down
DROP TABLE hub.site_apis;
