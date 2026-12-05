-- migrate:up

-- 작업장 W2a (docs/작업장.md 13.3): 블로그 글을 같이 쓰는 중인 상태 (Yjs 문서).
-- 판이 아니다: 쓰는 중 상태라 덮어쓴다. 판(item_versions)은 사람이 "버전 저장"을 누를 때만 생긴다
CREATE TABLE workshop.item_drafts (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  item_id uuid NOT NULL UNIQUE REFERENCES workshop.items (id),
  space_id uuid NOT NULL,
  state bytea NOT NULL CHECK (octet_length(state) <= 2097152),
  base_n integer NOT NULL DEFAULT 0 CHECK (base_n >= 0),
  updated_by_kind text NOT NULL CHECK (updated_by_kind IN ('owner', 'member')),
  updated_by_id uuid,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- migrate:down

DROP TABLE workshop.item_drafts;
