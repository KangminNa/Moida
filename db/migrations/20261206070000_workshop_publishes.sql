-- migrate:up

-- 작업장 W4c (docs/작업장.md 15.3): 발행 계획. 결과물 버전 하나(글 · 카드뉴스)를 바깥 대상(첫 대상은 검색의 구독 메일 흐름 하나)에
-- 보낼 계획으로 올리고, 관리자가 승인하면 같은 트랜잭션에서 대상 모듈이 한 번 받는다 (원칙 7: 늘 승인).
--   pending → approved(대상이 받음, sent_ref) · rejected · withdrawn. 본문은 바꾸지 않고 지우지 않는다 (원칙 2)
-- 보낼 곳(place)은 관리자만 고른다: 구독 흐름은 구독한 사람의 검색어라 에이전트 · 회원에게 보이지 않는다
CREATE TABLE workshop.publishes (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  item_id uuid NOT NULL REFERENCES workshop.items (id),
  -- 보낼 버전 (올릴 때 고정, 뒤에 새 버전이 나와도 바꾸지 않는다)
  item_version_id uuid NOT NULL REFERENCES workshop.item_versions (id),
  target text NOT NULL CHECK (target IN ('letter')),
  -- 보낼 곳: 대상 모듈의 열쇠 (구독 메일은 흐름). 올린 사람이 관리자가 아니면 승인할 때 정한다
  place text CHECK (char_length(place) BETWEEN 1 AND 700),
  place_label text CHECK (char_length(place_label) BETWEEN 1 AND 200),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 120),
  intro text NOT NULL DEFAULT '' CHECK (char_length(intro) <= 1000),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'rejected', 'withdrawn')),
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'member', 'agent')),
  by_id uuid,
  engine text CHECK (char_length(engine) <= 40),
  note text CHECK (char_length(note) BETWEEN 1 AND 1000),
  -- 대상이 받은 것 (구독 메일은 회차 id, 모듈 사이라 외래키 없음) · 그때 받는 사람 수
  sent_ref uuid,
  readers integer CHECK (readers >= 0),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT publishes_decided CHECK ((state = 'pending') = (decided_at IS NULL)),
  CONSTRAINT publishes_sent CHECK ((state = 'approved') = (sent_ref IS NOT NULL AND place IS NOT NULL AND readers IS NOT NULL)),
  CONSTRAINT publishes_label CHECK ((place IS NULL) = (place_label IS NULL))
);
CREATE UNIQUE INDEX publishes_once ON workshop.publishes (space_id, request_id);
-- 같은 버전 · 대상에 기다리는 계획은 하나, 같은 곳에 보낸 것은 한 번
CREATE UNIQUE INDEX publishes_open ON workshop.publishes (item_version_id, target) WHERE state = 'pending';
CREATE UNIQUE INDEX publishes_sent_once ON workshop.publishes (item_version_id, target, place) WHERE state = 'approved';
CREATE INDEX publishes_room ON workshop.publishes (room_id, created_at DESC);
CREATE INDEX publishes_pending ON workshop.publishes (space_id, created_at) WHERE state = 'pending';

CREATE FUNCTION workshop.publishes_fixed() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.space_id IS DISTINCT FROM OLD.space_id OR NEW.room_id IS DISTINCT FROM OLD.room_id
    OR NEW.item_id IS DISTINCT FROM OLD.item_id OR NEW.item_version_id IS DISTINCT FROM OLD.item_version_id
    OR NEW.target IS DISTINCT FROM OLD.target OR NEW.subject IS DISTINCT FROM OLD.subject
    OR NEW.intro IS DISTINCT FROM OLD.intro OR NEW.by_kind IS DISTINCT FROM OLD.by_kind
    OR NEW.by_id IS DISTINCT FROM OLD.by_id OR NEW.request_id IS DISTINCT FROM OLD.request_id
    OR OLD.state <> 'pending' THEN
    RAISE EXCEPTION '발행 계획은 바꾸지 않아요 (정한 계획은 그대로 둬요)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER publishes_fixed BEFORE UPDATE ON workshop.publishes
  FOR EACH ROW EXECUTE FUNCTION workshop.publishes_fixed();
CREATE TRIGGER publishes_no_delete BEFORE DELETE ON workshop.publishes
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 검색의 구독 메일이 작업장 발행분을 회차로 받는다: 회차의 출처 (search는 그날 흐름마다 하나, workshop은 계획마다 하나)
ALTER TABLE search.issues
  ADD COLUMN origin text NOT NULL DEFAULT 'search' CHECK (origin IN ('search', 'workshop')),
  ADD COLUMN origin_ref uuid,
  ADD CONSTRAINT issues_origin_ref CHECK ((origin = 'workshop') = (origin_ref IS NOT NULL));
ALTER TABLE search.issues DROP CONSTRAINT issues_space_id_key_cadence_format_slot_key;
CREATE UNIQUE INDEX issues_stream_slot ON search.issues (space_id, key, cadence, format, slot) WHERE origin = 'search';
CREATE UNIQUE INDEX issues_origin_once ON search.issues (space_id, origin_ref) WHERE origin_ref IS NOT NULL;

-- 발행분 회차의 그림 (카드뉴스의 장): 메일에는 서명한 링크로만 싣는다. 추가만 (원칙 2)
CREATE TABLE search.issue_images (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  issue_id uuid NOT NULL REFERENCES search.issues (id),
  page integer NOT NULL CHECK (page BETWEEN 1 AND 20),
  blob_hash text NOT NULL CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  width integer NOT NULL CHECK (width BETWEEN 100 AND 4000),
  height integer NOT NULL CHECK (height BETWEEN 100 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issue_id, page)
);
CREATE TRIGGER issue_images_fixed BEFORE UPDATE OR DELETE ON search.issue_images
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE search.issue_images;
DROP INDEX search.issues_origin_once;
DROP INDEX search.issues_stream_slot;
ALTER TABLE search.issues
  ADD CONSTRAINT issues_space_id_key_cadence_format_slot_key UNIQUE (space_id, key, cadence, format, slot);
ALTER TABLE search.issues DROP CONSTRAINT issues_origin_ref, DROP COLUMN origin_ref, DROP COLUMN origin;
DROP TABLE workshop.publishes;
DROP FUNCTION workshop.publishes_fixed();
