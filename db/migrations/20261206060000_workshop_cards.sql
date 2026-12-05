-- migrate:up
-- W4b (docs/작업장.md 15.2): 카드뉴스. 결과물 종류 card, 버전 하나가 장 N개의 묶음.
-- 버전의 card_slots는 장마다 슬롯 값({ cards: [{ slots }] }), template_version_id는 찍은 카드뉴스 템플릿 버전.
-- blob_hash는 첫 장의 PNG(목록의 미리보기), bytes는 모든 장의 합 (작업 · 회원 한도가 그대로 센다)
ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft', 'penpot', 'card'));
ALTER TABLE workshop.item_versions
  ADD COLUMN card_slots jsonb CHECK (jsonb_typeof(card_slots) = 'object' AND octet_length(card_slots::text) <= 200000),
  ADD COLUMN template_version_id uuid REFERENCES workshop.template_versions (id),
  ADD CONSTRAINT item_versions_card CHECK (
    (card_slots IS NULL) = (template_version_id IS NULL)
    AND (card_slots IS NULL OR (body IS NULL AND blob_hash IS NOT NULL))
  );

-- 장마다 찍은 PNG: 추가만 (원칙 2). 버전마다 1..20장
CREATE TABLE workshop.card_pages (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  item_version_id uuid NOT NULL REFERENCES workshop.item_versions (id),
  page integer NOT NULL CHECK (page BETWEEN 1 AND 20),
  blob_hash text NOT NULL CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  bytes bigint NOT NULL CHECK (bytes > 0),
  width integer NOT NULL CHECK (width BETWEEN 100 AND 4000),
  height integer NOT NULL CHECK (height BETWEEN 100 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_version_id, page)
);
CREATE TRIGGER card_pages_fixed BEFORE UPDATE OR DELETE ON workshop.card_pages
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE workshop.card_pages;
ALTER TABLE workshop.item_versions
  DROP CONSTRAINT item_versions_card, DROP COLUMN template_version_id, DROP COLUMN card_slots;
ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft', 'penpot'));
