-- migrate:up

-- Moida 3 검색 S4 (docs/검색.md 13c장): 발전 루프.
-- AI는 하루 한 번 판정 일 · 제안 일만 하고, 검색을 바꾸는 길은 서버의 견주기 → 질문 20% 시범 → 관리자 반영 하나뿐이다.

-- 판정: (질문 열쇠, 카드) 하나에 관련도 0 · 1 · 2. 추가만. 쓰는 값은 사람 판정의 마지막, 없으면 AI의 마지막
CREATE TABLE search.judgments (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 600),
  card_id uuid NOT NULL REFERENCES search.cards (id),
  grade smallint NOT NULL CHECK (grade BETWEEN 0 AND 2),
  judged_by text NOT NULL CHECK (judged_by IN ('owner', 'ai')),
  task_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX judgments_key ON search.judgments (space_id, key, card_id, created_at DESC);
CREATE INDEX judgments_recent ON search.judgments (space_id, created_at DESC);
CREATE TRIGGER judgments_append_only BEFORE UPDATE OR DELETE ON search.judgments
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 골든 질문: 질문 + 꼭 나와야 할 카드 + 나오면 안 될 카드. AI가 후보를 올리고 관리자가 고른다.
-- "쉼"(꼭 나와야 할 카드가 모두 만료 · 바뀜)은 칸이 아니라 읽을 때 계산한다
CREATE TABLE search.goldens (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  q text NOT NULL CHECK (char_length(q) BETWEEN 1 AND 200),
  must uuid[] NOT NULL CHECK (cardinality(must) BETWEEN 1 AND 10),
  must_not uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(must_not) <= 10),
  status text NOT NULL CHECK (status IN ('candidate', 'active', 'retired')),
  created_by text NOT NULL CHECK (created_by IN ('owner', 'ai')),
  task_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX goldens_space ON search.goldens (space_id, status, created_at DESC);

-- 견주기: 규칙 · 가중치 후보 한 벌. 후보 규칙은 rules에 넣지 않고 여기에만 두다가 반영할 때 rules에 active로 넣는다.
-- comparing → piloting → won → adopted, 어디서든 lost · dropped. 끝나지 않은 견주기는 공간에 하나
CREATE TABLE search.trials (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  add_rules jsonb NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(add_rules) = 'array' AND jsonb_array_length(add_rules) <= 20),
  retire_rule_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(retire_rule_ids) <= 20),
  weights jsonb CHECK (weights IS NULL OR jsonb_typeof(weights) = 'object'),
  why text NOT NULL CHECK (char_length(why) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'comparing'
    CHECK (status IN ('comparing', 'piloting', 'won', 'lost', 'adopted', 'dropped')),
  skip_pilot boolean NOT NULL DEFAULT false,
  compare jsonb,
  pilot jsonb,
  created_by text NOT NULL CHECK (created_by IN ('owner', 'ai')),
  task_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CONSTRAINT trials_something CHECK (
    jsonb_array_length(add_rules) > 0 OR cardinality(retire_rule_ids) > 0 OR weights IS NOT NULL),
  CONSTRAINT trials_pilot_owner CHECK (NOT skip_pilot OR created_by = 'owner')
);
CREATE UNIQUE INDEX trials_open ON search.trials (space_id)
  WHERE status IN ('comparing', 'piloting', 'won');
CREATE INDEX trials_space ON search.trials (space_id, created_at DESC);

-- 루프 일: 판정(judge) · 제안(tune)은 AI 일, 세기(credit)는 서버 일. 공간 · 종류마다 하루(Asia/Seoul) 한 번.
-- batch는 판정 일이 받는 표본(질문 열쇠마다 카드 id들), result는 끝난 뒤의 요약
CREATE TABLE search.loop_runs (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('judge', 'tune', 'credit')),
  day date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'failed')),
  batch jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(batch) = 'array'),
  result jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(result) = 'object'),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  UNIQUE (space_id, kind, day)
);

-- 시범 중인 검색의 쪽. 시범 동안에는 지금 판(now)으로 찾은 검색에도 견주기 id를 적어 같은 기간을 견준다
ALTER TABLE search.queries ADD COLUMN trial_id uuid REFERENCES search.trials (id);
ALTER TABLE search.queries ADD COLUMN arm text CHECK (arm IN ('now', 'pilot'));
ALTER TABLE search.queries ADD CONSTRAINT queries_arm CHECK ((trial_id IS NULL) = (arm IS NULL));
CREATE INDEX queries_trial ON search.queries (trial_id, arm) WHERE trial_id IS NOT NULL;
CREATE INDEX queries_recent ON search.queries (space_id, created_at DESC);

-- 모집단: 후보 가중치는 판 번호가 없어 견주기 id를 함께 적고, 위(top) 카드 수를 적는다 (지표는 위 카드만 본다)
ALTER TABLE search.populations ADD COLUMN trial_id uuid REFERENCES search.trials (id);
ALTER TABLE search.populations ADD COLUMN top_size integer CHECK (top_size >= 0);

-- 출처 누름: (검색, 카드)마다 한 번. 사람은 세지 않는다
CREATE TABLE search.clicks (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  query_id uuid NOT NULL REFERENCES search.queries (id),
  card_id uuid NOT NULL REFERENCES search.cards (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (query_id, card_id)
);
CREATE TRIGGER clicks_append_only BEFORE UPDATE OR DELETE ON search.clicks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE search.clicks;
ALTER TABLE search.populations DROP COLUMN top_size;
ALTER TABLE search.populations DROP COLUMN trial_id;
DROP INDEX search.queries_recent;
ALTER TABLE search.queries DROP CONSTRAINT queries_arm;
ALTER TABLE search.queries DROP COLUMN arm;
ALTER TABLE search.queries DROP COLUMN trial_id;
DROP TABLE search.loop_runs;
DROP TABLE search.trials;
DROP TABLE search.goldens;
DROP TABLE search.judgments;
