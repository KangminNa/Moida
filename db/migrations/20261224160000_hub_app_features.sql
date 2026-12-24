-- migrate:up
-- V5c 앱 기능 기록 (2026-12-24, docs/허브.md 5z-2장).
-- 기능 카드 = 앱이나 사이트의 기능 하나(쪽지 보내기 · 쪽지 답장하기)를 언제 쓰고 어떻게 하고 무엇을 보고 끝났다고 아는지.
-- 사용법(app_notes)의 12줄은 기능이 늘수록 줄어들어, 기능마다 카드를 따로 두고 맡은 일의 카드만 화면 모델에게 준다.
-- 정리는 사용법과 같은 큐(app_note_queue)에서 한 번에 한다. 판은 추가만, 사람이 고친 판(pinned)은 옮기지 않는다 (원칙 2 · 3)
CREATE TABLE hub.app_features (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  -- 자리는 app_notes와 같다: 앱은 OS마다, 사이트는 하나
  os text NOT NULL CHECK (os IN ('windows', 'macos', 'linux', '')),
  app text NOT NULL DEFAULT '' CHECK (char_length(app) <= 100),
  site text NOT NULL DEFAULT '' CHECK (char_length(site) <= 253),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  disabled boolean NOT NULL DEFAULT false,
  pinned boolean NOT NULL DEFAULT false,
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  fails integer NOT NULL DEFAULT 0 CHECK (fails >= 0),
  -- 지금 판을 보고 한 최근 다섯 번 (o 성공 · x 실패). x가 셋 이상이면 새 판이 나올 때까지 보내지 않는다
  recent text NOT NULL DEFAULT '' CHECK (recent ~ '^[ox]{0,5}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT app_features_place CHECK ((app = '') <> (site = '') AND (os = '') = (app = '')),
  CONSTRAINT app_features_key UNIQUE (space_id, os, app, site, name)
);

-- 카드의 판 (추가만)
CREATE TABLE hub.app_feature_revisions (
  feature_id uuid NOT NULL REFERENCES hub.app_features(id),
  revision integer NOT NULL CHECK (revision > 0),
  -- 언제 쓰나 · 하는 법 · 끝난 모습
  use_when text NOT NULL CHECK (char_length(use_when) <= 200),
  steps text[] NOT NULL CHECK (cardinality(steps) BETWEEN 1 AND 8),
  done_when text NOT NULL CHECK (char_length(done_when) <= 200),
  by text NOT NULL CHECK (by IN ('moda', 'human')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  -- 배운 일 (hub.scripts의 id를 값으로만: 앱 안의 일은 기록이 늦게 올 수 있다). 사람이 고친 판은 비운다
  from_script_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (feature_id, revision)
);
CREATE TRIGGER app_feature_revisions_append_only BEFORE DELETE OR UPDATE ON hub.app_feature_revisions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 그 일이 보고 한 카드의 이름과 판 (Moda가 고른 것. 고르지 않았으면 비운다)
ALTER TABLE hub.app_note_queue
  ADD COLUMN feature text NOT NULL DEFAULT '' CHECK (char_length(feature) <= 40),
  ADD COLUMN feature_revision integer CHECK (feature_revision > 0);

-- 이미 해낸 일을 한 번 훑어 첫 카드를 만든다: 자리마다 최근 다섯 (배울 만큼 긴 것만)
UPDATE hub.app_note_queue q
SET kind = 'new', state = 'queued', settled_at = NULL, taken_at = NULL
FROM (
  SELECT id, row_number() OVER (PARTITION BY space_id, os, app, site ORDER BY id DESC) AS nth
  FROM hub.app_note_queue
  WHERE kind IN ('recovered', 'new', 'used') AND state IN ('done', 'skipped')
    AND turns >= 3 AND jsonb_array_length(trail) > 0
) old
WHERE q.id = old.id AND old.nth <= 5;

-- migrate:down
ALTER TABLE hub.app_note_queue DROP COLUMN feature_revision, DROP COLUMN feature;
DROP TABLE hub.app_feature_revisions;
DROP TABLE hub.app_features;
