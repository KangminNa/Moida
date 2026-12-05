-- migrate:up

-- 작업장 W3e-2 (docs/작업장.md 14.6): 검토 먼저. 관리자가 작업에 켜면 회원 · 에이전트가 저장한 버전마다 검토 하나.
-- 2분 모은 뒤 그 버전이 아직 마지막이면 검토 에이전트의 일(room_review)을 연다. 교정은 제안 · 댓글로, 끝에 판정.
-- 지우지 않고 상태는 앞으로만 (queued → open → done · failed, queued → skipped)
ALTER TABLE workshop.rooms
  ADD COLUMN review_first boolean NOT NULL DEFAULT false,
  ADD COLUMN review_daily integer NOT NULL DEFAULT 20 CONSTRAINT rooms_review_daily CHECK (review_daily BETWEEN 1 AND 100);

CREATE TABLE workshop.reviews (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  item_id uuid NOT NULL REFERENCES workshop.items (id),
  item_version_id uuid NOT NULL REFERENCES workshop.item_versions (id),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'open', 'done', 'skipped', 'failed')),
  skip_reason text CHECK (skip_reason IN ('newer', 'daily_limit', 'off')),
  verdict text CHECK (verdict IN ('pass', 'fix', 'reject')),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 500),
  opened_at timestamptz,
  ended_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reviews_verdict CHECK ((state = 'done') = (verdict IS NOT NULL)),
  CONSTRAINT reviews_skipped CHECK ((state = 'skipped') = (skip_reason IS NOT NULL))
);
-- 버전마다 검토는 하나
CREATE UNIQUE INDEX reviews_version ON workshop.reviews (item_version_id);
-- 2분 지난 것을 여는 마감 작업 · 시간이 지난 열린 것
CREATE INDEX reviews_waiting ON workshop.reviews (created_at) WHERE state IN ('queued', 'open');
-- 작업의 오늘 검토 수 (하루 한도)
CREATE INDEX reviews_room ON workshop.reviews (room_id, created_at);

CREATE FUNCTION workshop.reviews_fixed() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.item_version_id IS DISTINCT FROM OLD.item_version_id OR NEW.item_id IS DISTINCT FROM OLD.item_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR OLD.state IN ('done', 'skipped', 'failed')
    OR (OLD.state = 'open' AND NEW.state IN ('queued', 'skipped')) THEN
    RAISE EXCEPTION '검토는 앞으로만 바뀌어요';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reviews_fixed BEFORE UPDATE ON workshop.reviews
  FOR EACH ROW EXECUTE FUNCTION workshop.reviews_fixed();
CREATE TRIGGER reviews_no_delete BEFORE DELETE ON workshop.reviews
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 검토가 남긴 댓글 · 제안 (화면의 "검토" 표시)
ALTER TABLE workshop.comments ADD COLUMN review_id uuid REFERENCES workshop.reviews (id);
ALTER TABLE workshop.suggestions ADD COLUMN review_id uuid REFERENCES workshop.reviews (id);
CREATE INDEX comments_review ON workshop.comments (review_id) WHERE review_id IS NOT NULL;
CREATE INDEX suggestions_review ON workshop.suggestions (review_id) WHERE review_id IS NOT NULL;

-- migrate:down
DROP INDEX workshop.suggestions_review;
DROP INDEX workshop.comments_review;
ALTER TABLE workshop.suggestions DROP COLUMN review_id;
ALTER TABLE workshop.comments DROP COLUMN review_id;
DROP TABLE workshop.reviews;
DROP FUNCTION workshop.reviews_fixed();
ALTER TABLE workshop.rooms DROP COLUMN review_daily, DROP COLUMN review_first;
