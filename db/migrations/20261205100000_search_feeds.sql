-- migrate:up

-- Moida 3 검색 S6 (docs/검색.md 13f): 카테고리마다 매일 공공데이터 API에서 카드를 모은다 (AI 없음, 원칙 6).
-- 관리자가 API 하나(주소 · 서비스 키 · 항목 자리 · 칸 맞추기)를 주제 칸에 붙이면, 서버가 매일 03시(Asia/Seoul)에 한 번 불러
-- 항목마다 카드를 쌓는다 (같은 내용은 한 번). 리서처 에이전트의 수집(collects)과 따로 돌고 수집 한도를 쓰지 않는다.
-- 서비스 키는 서버 키로 잠근다 (원칙 8, 화면 · AI에 나가지 않는다)
CREATE TABLE search.feeds (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  topic_id uuid NOT NULL REFERENCES search.topics (id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  url text NOT NULL CHECK (url ~ '^https://' AND char_length(url) <= 2000),
  key_ciphertext bytea,
  key_nonce bytea,
  items_path text NOT NULL DEFAULT '' CHECK (char_length(items_path) <= 200),
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'object'),
  kind text NOT NULL CHECK (kind IN ('event', 'place', 'policy', 'notice', 'fact', 'news')),
  source_name text NOT NULL CHECK (char_length(source_name) BETWEEN 1 AND 200),
  license text NOT NULL DEFAULT '' CHECK (char_length(license) <= 60),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  last_slot date,
  last_run_at timestamptz,
  last_cards integer NOT NULL DEFAULT 0 CHECK (last_cards >= 0),
  last_error text NOT NULL DEFAULT '' CHECK (char_length(last_error) <= 300),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((key_ciphertext IS NULL) = (key_nonce IS NULL)),
  UNIQUE (space_id, name)
);
CREATE INDEX feeds_topic ON search.feeds (topic_id);

-- API가 넣은 카드 (어느 API의 항목인지)
ALTER TABLE search.cards ADD COLUMN feed_id uuid REFERENCES search.feeds (id);
CREATE INDEX cards_feed ON search.cards (feed_id) WHERE feed_id IS NOT NULL;

-- migrate:down

DROP INDEX search.cards_feed;
ALTER TABLE search.cards DROP COLUMN feed_id;
DROP TABLE search.feeds;
