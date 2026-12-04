-- migrate:up

-- Moida 3 검색 S3 (docs/검색.md 13b장): 메일 가입 · 약관 · 횟수 · 글 일 · 글.
-- 검색은 메일로 가입한 사람(reader)만 쓴다. 카드와 글에는 공개 여부가 없다 (2026-12-04 사용자 결정).

-- 카드의 공개 여부를 뺀다: 들어온 카드는 모두 검색에 나오고, 거르는 것은 로그인 하나다
CREATE OR REPLACE FUNCTION search.cards_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF current_setting('cairn.allow_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '카드는 지우지 않아요 (새 카드로 바꿔요)';
  END IF;
  IF (to_jsonb(NEW) - 'replaced_by' - 'version') IS DISTINCT FROM (to_jsonb(OLD) - 'replaced_by' - 'version') THEN
    RAISE EXCEPTION '카드의 내용은 바꾸지 않아요 (새 카드를 쌓아요)';
  END IF;
  IF OLD.replaced_by IS NOT NULL AND NEW.replaced_by IS DISTINCT FROM OLD.replaced_by THEN
    RAISE EXCEPTION '이미 다른 카드로 바뀐 카드예요';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE search.cards DROP COLUMN visibility;

-- 검색 기록의 묻는 쪽: 방문자 대신 가입한 사람
ALTER TABLE search.queries DROP CONSTRAINT queries_asked_by_check;
ALTER TABLE search.queries ADD CONSTRAINT queries_asked_by_check
  CHECK (asked_by IN ('owner', 'ai', 'visitor', 'reader'));

-- 가입한 사람: 메일 주소뿐. 탈퇴하면 주소를 지우고 left_at만 남긴다 (개인정보)
CREATE TABLE search.readers (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  email text CHECK (char_length(email) <= 254),
  email_key text CHECK (char_length(email_key) <= 254),
  terms_version integer NOT NULL CHECK (terms_version >= 1),
  privacy_version integer NOT NULL CHECK (privacy_version >= 1),
  left_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT readers_left CHECK ((left_at IS NULL) = (email IS NOT NULL AND email_key IS NOT NULL))
);
CREATE UNIQUE INDEX readers_email ON search.readers (space_id, email_key) WHERE left_at IS NULL;
CREATE INDEX readers_space ON search.readers (space_id, created_at DESC);

-- 로그인: 토큰 원문은 쿠키에만, 여기는 sha256
CREATE TABLE search.reader_sessions (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  reader_id uuid NOT NULL REFERENCES search.readers (id),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX reader_sessions_token ON search.reader_sessions (token_hash);
CREATE INDEX reader_sessions_reader ON search.reader_sessions (reader_id) WHERE ended_at IS NULL;

-- 약관 · 개인정보처리방침: 판마다 한 줄 (추가만). 둘 다 있어야 가입을 받는다
CREATE TABLE search.terms (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('terms', 'privacy')),
  version integer NOT NULL CHECK (version >= 1),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 50000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, kind, version)
);
CREATE TRIGGER terms_append_only BEFORE UPDATE OR DELETE ON search.terms
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 쓸 수 있는 횟수 설정: 공간마다 한 줄. 없으면 코드의 기본값 (무료 10 · 주마다 3 · 공간 하루 새 글 100)
CREATE TABLE search.quota (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL UNIQUE,
  free_total integer NOT NULL CHECK (free_total BETWEEN 0 AND 10000),
  weekly integer NOT NULL CHECK (weekly BETWEEN 0 AND 1000),
  space_daily integer NOT NULL CHECK (space_daily BETWEEN 0 AND 100000),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 글: 모집단 하나에 하나 (추가만). 본문은 정해진 모양의 JSON, 서버가 HTML로 그린다
CREATE TABLE search.articles (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  population_hash text NOT NULL CHECK (population_hash ~ '^[0-9a-f]{64}$'),
  category text NOT NULL DEFAULT '' CHECK (char_length(category) <= 30),
  reading jsonb NOT NULL CHECK (jsonb_typeof(reading) = 'object' AND octet_length(reading::text) <= 4096),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND octet_length(body::text) <= 32768),
  card_ids uuid[] NOT NULL CHECK (cardinality(card_ids) <= 100),
  base_article_id uuid REFERENCES search.articles (id),
  write_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, key, population_hash)
);
CREATE INDEX articles_key ON search.articles (space_id, key, created_at DESC);
CREATE INDEX articles_space ON search.articles (space_id, created_at DESC);
CREATE TRIGGER articles_append_only BEFORE UPDATE OR DELETE ON search.articles
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 글 일: Moda 에이전트에게 맡긴 쓰기 하나의 상태. task와는 값(요청 id = search-write:<id>)으로만 잇는다
CREATE TABLE search.writes (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  population_hash text NOT NULL CHECK (population_hash ~ '^[0-9a-f]{64}$'),
  mode text NOT NULL CHECK (mode IN ('new', 'diff')),
  base_article_id uuid REFERENCES search.articles (id),
  reader_id uuid REFERENCES search.readers (id),
  status text NOT NULL DEFAULT 'writing' CHECK (status IN ('writing', 'done', 'failed')),
  tries integer NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 10),
  error text NOT NULL DEFAULT '' CHECK (char_length(error) <= 500),
  article_id uuid REFERENCES search.articles (id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT writes_diff CHECK ((mode = 'diff') = (base_article_id IS NOT NULL)),
  CONSTRAINT writes_done CHECK ((status = 'done') = (article_id IS NOT NULL))
);
-- 같은 모집단에 도는 글 일은 하나
CREATE UNIQUE INDEX writes_running ON search.writes (space_id, key, population_hash) WHERE status = 'writing';
CREATE INDEX writes_space ON search.writes (space_id, created_at DESC);

-- 쓴 횟수: 글을 받은 검색 한 번이 한 줄 (추가만). 같은 사람 · 같은 질문 열쇠 · 같은 주는 한 번만 센다
CREATE TABLE search.uses (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  reader_id uuid NOT NULL REFERENCES search.readers (id),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  article_id uuid NOT NULL REFERENCES search.articles (id),
  paid_by text NOT NULL CHECK (paid_by IN ('free', 'weekly')),
  week_start date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reader_id, key, week_start)
);
CREATE INDEX uses_reader ON search.uses (reader_id, week_start);
CREATE TRIGGER uses_append_only BEFORE UPDATE OR DELETE ON search.uses
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE search.uses;
DROP TABLE search.writes;
DROP TABLE search.articles;
DROP TABLE search.quota;
DROP TABLE search.terms;
DROP TABLE search.reader_sessions;
DROP TABLE search.readers;
ALTER TABLE search.queries DROP CONSTRAINT queries_asked_by_check;
ALTER TABLE search.queries ADD CONSTRAINT queries_asked_by_check
  CHECK (asked_by IN ('owner', 'ai', 'visitor'));
ALTER TABLE search.cards ADD COLUMN visibility text NOT NULL DEFAULT 'private'
  CHECK (visibility IN ('public', 'private'));
