-- migrate:up

-- Moida 3 검색 S2 (docs/검색.md 13장): 카드(raw) · 규칙 · 가중치 판 · 모집단 · 검색 기록. AI 없이 서버가 질문 → 모집단까지 간다.
-- 다른 모듈과 외래키를 두지 않는다 (작업 id는 값으로만).
CREATE SCHEMA search;

-- 카드: 구조를 가진 짧은 글 (원문 페이지를 옮기지 않는다). 추가만 한다(원칙 2): 내용 칸은 바뀌지 않고,
-- 바뀐 내용은 새 카드를 쌓고 옛 카드에 replaced_by를 한 번 적는다. 공개 여부만 관리자가 바꾼다
CREATE TABLE search.cards (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('event', 'place', 'policy', 'notice', 'fact', 'news', 'output')),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 30),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  line text NOT NULL CHECK (char_length(line) BETWEEN 1 AND 200),
  facts jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(facts) = 'object' AND octet_length(facts::text) <= 4096),
  region text CHECK (region ~ '^[0-9]{2,10}$'),
  starts_on date,
  ends_on date,
  topics text[] NOT NULL DEFAULT '{}' CHECK (cardinality(topics) <= 12),
  quote text NOT NULL DEFAULT '' CHECK (char_length(quote) <= 300),
  url text NOT NULL CHECK (url ~ '^https://' AND char_length(url) <= 2000),
  source_name text NOT NULL CHECK (char_length(source_name) BETWEEN 1 AND 100),
  license text NOT NULL DEFAULT '' CHECK (char_length(license) <= 60),
  fetched_at timestamptz NOT NULL,
  grep_text text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
  expires_at timestamptz,
  replaced_by uuid REFERENCES search.cards (id),
  task_id uuid,
  created_by text NOT NULL CHECK (created_by IN ('owner', 'ai', 'collector')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cards_dates CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT cards_not_self CHECK (replaced_by IS NULL OR replaced_by <> id)
);
-- 같은 내용은 한 번만
CREATE UNIQUE INDEX cards_digest ON search.cards (space_id, digest);
-- grep (pg_bigm: 두 글자 단위, 한국어도)
CREATE INDEX cards_grep ON search.cards USING gin (grep_text gin_bigm_ops);
-- 콘솔 목록 (최근 것부터)
CREATE INDEX cards_space ON search.cards (space_id, created_at DESC);

CREATE FUNCTION search.cards_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF current_setting('cairn.allow_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '카드는 지우지 않아요 (새 카드로 바꾸거나 비공개로 돌려요)';
  END IF;
  IF (to_jsonb(NEW) - 'visibility' - 'replaced_by' - 'version')
     IS DISTINCT FROM (to_jsonb(OLD) - 'visibility' - 'replaced_by' - 'version') THEN
    RAISE EXCEPTION '카드의 내용은 바꾸지 않아요 (새 카드를 쌓아요)';
  END IF;
  IF OLD.replaced_by IS NOT NULL AND NEW.replaced_by IS DISTINCT FROM OLD.replaced_by THEN
    RAISE EXCEPTION '이미 다른 카드로 바뀐 카드예요';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER cards_fixed BEFORE UPDATE OR DELETE ON search.cards
  FOR EACH ROW EXECUTE FUNCTION search.cards_fixed();

-- 규칙 사전: 질문 읽기(같은 말 · 지역 · 날짜 표현 · 카테고리 · 버릴 말)와 관련 붙이기(relate).
-- 한 줄씩 상태를 갖고(candidate · active · retired), 사람이 쓴 규칙은 AI가 내리지 못한다 (원칙 3)
CREATE TABLE search.rules (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('synonym', 'region', 'when', 'category', 'stop', 'relate')),
  term text NOT NULL CHECK (char_length(term) BETWEEN 1 AND 60),
  value jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(value) = 'object' AND octet_length(value::text) <= 2048),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('candidate', 'active', 'retired')),
  created_by text NOT NULL CHECK (created_by IN ('owner', 'ai')),
  task_id uuid,
  helpful integer NOT NULL DEFAULT 0 CHECK (helpful >= 0),
  harmful integer NOT NULL DEFAULT 0 CHECK (harmful >= 0),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- 쓰는 규칙은 종류 · 낱말마다 하나
CREATE UNIQUE INDEX rules_active ON search.rules (space_id, kind, term) WHERE status = 'active';
CREATE INDEX rules_space ON search.rules (space_id, kind, created_at DESC);

-- 가중치: 한 벌이 한 판 (추가만). 쓰는 판은 seq가 가장 큰 것, 없으면 코드의 기본 판(seq 0)
CREATE TABLE search.weights (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq >= 1),
  "values" jsonb NOT NULL CHECK (jsonb_typeof("values") = 'object' AND octet_length("values"::text) <= 2048),
  created_by text NOT NULL CHECK (created_by IN ('owner', 'ai')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, seq)
);
CREATE TRIGGER weights_append_only BEFORE UPDATE OR DELETE ON search.weights
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 모집단: 해시 = 카드 id들 + 가중치 판 + 쓴 규칙. S3에서 글 캐시의 열쇠가 된다
CREATE TABLE search.populations (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  card_ids uuid[] NOT NULL CHECK (cardinality(card_ids) <= 100),
  weights_seq integer NOT NULL CHECK (weights_seq >= 0),
  rules_digest text NOT NULL CHECK (rules_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, hash)
);
CREATE TRIGGER populations_append_only BEFORE UPDATE OR DELETE ON search.populations
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 검색 기록 (추가만). 누가 물었는지(IP 등)는 남기지 않고 쪽(owner · ai · visitor)만
CREATE TABLE search.queries (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  q text NOT NULL CHECK (char_length(q) BETWEEN 1 AND 200),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  reading jsonb NOT NULL CHECK (jsonb_typeof(reading) = 'object' AND octet_length(reading::text) <= 4096),
  population_hash text NOT NULL CHECK (population_hash ~ '^[0-9a-f]{64}$'),
  size integer NOT NULL CHECK (size >= 0),
  asked_by text NOT NULL CHECK (asked_by IN ('owner', 'ai', 'visitor')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX queries_space ON search.queries (space_id, created_at DESC);
CREATE INDEX queries_key ON search.queries (space_id, key);
CREATE TRIGGER queries_append_only BEFORE UPDATE OR DELETE ON search.queries
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP SCHEMA search CASCADE;
