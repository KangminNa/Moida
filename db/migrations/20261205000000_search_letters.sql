-- migrate:up

-- Moida 3 검색 S5 (docs/검색.md 13d · 13e): 구독 메일 · 요청 글 · 매일 칸 수집.
-- 구독은 질문 글 하나를 정해진 때(매일 · 매주 · 한 번)에 다시 찾아, 지난 회차 뒤에 새로 생긴 카드만 메일 한 통으로 보낸다.
-- 요청 글은 카드가 모자란 질문에 리서처 에이전트가 자료를 모아(수집) 카드를 쌓고, 다시 찾아 메일 한 통을 보낸다.

-- 주제 칸: (카테고리, 지역). 지역 ''은 전국. AI가 새 칸을 만나면 후보로 올리고, 관리자가 켜면(active) 매일 모은다
CREATE TABLE search.topics (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 30),
  region text NOT NULL DEFAULT '' CHECK (region = '' OR region ~ '^[0-9]{2,10}$'),
  status text NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'active', 'retired')),
  created_by text NOT NULL CHECK (created_by IN ('owner', 'ai')),
  requests integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, category, region)
);

-- 수집: 칸(또는 카테고리가 없는 질문 열쇠) 하나를 리서처 에이전트가 한 번 모으는 일. collecting → done · failed (1시간).
-- 도는 수집은 칸마다 · 열쇠마다 하나, 매일 수집은 칸 · 열쇠마다 하루 하나
CREATE TABLE search.collects (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  topic_id uuid REFERENCES search.topics (id),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  q text NOT NULL CHECK (char_length(q) BETWEEN 1 AND 200),
  reading jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(reading) = 'object'),
  why text NOT NULL CHECK (why IN ('request', 'daily')),
  slot date NOT NULL,
  status text NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting', 'done', 'failed')),
  task_id uuid,
  cards integer NOT NULL DEFAULT 0 CHECK (cards >= 0),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX collects_running_topic ON search.collects (topic_id)
  WHERE status = 'collecting' AND topic_id IS NOT NULL;
CREATE UNIQUE INDEX collects_running_key ON search.collects (space_id, key)
  WHERE status = 'collecting' AND topic_id IS NULL;
CREATE UNIQUE INDEX collects_daily_topic ON search.collects (topic_id, slot)
  WHERE why = 'daily' AND topic_id IS NOT NULL;
CREATE UNIQUE INDEX collects_daily_key ON search.collects (space_id, key, slot)
  WHERE why = 'daily' AND topic_id IS NULL;
CREATE INDEX collects_space ON search.collects (space_id, created_at DESC);

-- 수집이 넣은 카드 (그 수집의 작업 토큰으로 save_card를 부르면 적힌다)
ALTER TABLE search.cards ADD COLUMN collect_id uuid REFERENCES search.collects (id);
CREATE INDEX cards_collect ON search.cards (collect_id) WHERE collect_id IS NOT NULL;

-- 구독: 질문 글 하나 + 때 + 모양. 회차마다 질문을 다시 읽는다. 한 번(once)은 요청 글: 그 수집이 끝나면 한 통 보내고 끝난다.
-- 사람마다 살아 있는 구독 수는 quota.subscriptions_max (요청 글은 세지 않고 requests_open으로)
CREATE TABLE search.subscriptions (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  reader_id uuid NOT NULL REFERENCES search.readers (id),
  q text NOT NULL CHECK (char_length(q) BETWEEN 1 AND 200),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  category text NOT NULL DEFAULT '' CHECK (char_length(category) <= 30),
  region text NOT NULL DEFAULT '' CHECK (region = '' OR region ~ '^[0-9]{2,10}$'),
  cadence text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'once')),
  format text NOT NULL CHECK (format IN ('newsletter', 'list', 'calendar')),
  collect_id uuid REFERENCES search.collects (id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'stopped', 'done')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  CONSTRAINT subscriptions_once CHECK ((cadence = 'once') = (collect_id IS NOT NULL)),
  CONSTRAINT subscriptions_once_newsletter CHECK (cadence <> 'once' OR format = 'newsletter')
);
CREATE INDEX subscriptions_reader ON search.subscriptions (reader_id, status);
CREATE INDEX subscriptions_stream ON search.subscriptions (space_id, key, cadence, format)
  WHERE status = 'active';

-- 회차: 흐름(질문 열쇠 · 때 · 모양) 하나의 그날 한 통. 지난 30일 회차 뒤에 새로 생긴 카드만 싣는다.
-- collecting(요청 글의 수집을 기다림) → writing(뉴스레터 글 일) → ready(승인 기다림) → sending → sent, 또는 skipped
CREATE TABLE search.issues (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  q text NOT NULL CHECK (char_length(q) BETWEEN 1 AND 200),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  cadence text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'once')),
  format text NOT NULL CHECK (format IN ('newsletter', 'list', 'calendar')),
  slot date NOT NULL,
  status text NOT NULL DEFAULT 'ready'
    CHECK (status IN ('collecting', 'writing', 'ready', 'sending', 'sent', 'skipped')),
  reason text NOT NULL DEFAULT '' CHECK (reason IN ('', 'no_news', 'write_failed', 'not_found', 'by_owner')),
  card_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(card_ids) <= 60),
  collect_id uuid REFERENCES search.collects (id),
  write_id uuid REFERENCES search.writes (id),
  article_id uuid REFERENCES search.articles (id),
  subject text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
  markdown text NOT NULL DEFAULT '' CHECK (char_length(markdown) <= 20000),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (space_id, key, cadence, format, slot)
);
CREATE INDEX issues_space ON search.issues (space_id, status, created_at DESC);

-- 보내기: 회차 하나 · 구독 하나에 한 줄. 주소는 적지 않는다 (보낼 때 가입한 사람에서 읽는다).
-- pending → sent · failed(3번) · skipped(탈퇴 · 해지). 메일 한도에 막히면 pending 그대로 다음 차례에
CREATE TABLE search.deliveries (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  issue_id uuid NOT NULL REFERENCES search.issues (id),
  subscription_id uuid NOT NULL REFERENCES search.subscriptions (id),
  reader_id uuid NOT NULL REFERENCES search.readers (id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  tries integer NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 3),
  error text NOT NULL DEFAULT '' CHECK (char_length(error) <= 300),
  claimed_at timestamptz,
  sent_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issue_id, subscription_id)
);
CREATE INDEX deliveries_pending ON search.deliveries (space_id, created_at) WHERE status = 'pending';

-- 횟수 설정: 자동 보내기 · 사람마다 구독 수 · 하루 수집 수 · 사람마다 열린 요청 수
ALTER TABLE search.quota
  ADD COLUMN letters_auto boolean NOT NULL DEFAULT false,
  ADD COLUMN subscriptions_max integer NOT NULL DEFAULT 1 CHECK (subscriptions_max BETWEEN 0 AND 20),
  ADD COLUMN collects_daily integer NOT NULL DEFAULT 30 CHECK (collects_daily BETWEEN 0 AND 1000),
  ADD COLUMN requests_open integer NOT NULL DEFAULT 3 CHECK (requests_open BETWEEN 0 AND 20);

-- migrate:down
ALTER TABLE search.quota
  DROP COLUMN requests_open,
  DROP COLUMN collects_daily,
  DROP COLUMN subscriptions_max,
  DROP COLUMN letters_auto;
DROP TABLE search.deliveries;
DROP TABLE search.issues;
DROP TABLE search.subscriptions;
DROP INDEX search.cards_collect;
ALTER TABLE search.cards DROP COLUMN collect_id;
DROP TABLE search.collects;
DROP TABLE search.topics;
