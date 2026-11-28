-- migrate:up
-- 쓰지 않는 표 지우기 (2026-11-28 정리, 기획서 결정 2026-11-14 "쓰지 않는 표는 지운다"):
--   vault.wiki_aliases는 합쳐진 wiki의 옛 주소를 두려고 미리 만든 표인데 읽고 쓰는 코드가 하나도 없다
--   (wiki 대체는 wiki_replaces가 맡는다). 혹시 줄이 있으면 지우지 않고 멈춘다: 들어온 정보는 버리지 않는다 (원칙 2)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM vault.wiki_aliases) THEN
    RAISE EXCEPTION 'vault.wiki_aliases에 줄이 있어 지우지 않아요. 내용을 확인한 뒤 다시 실행하세요';
  END IF;
END $$;
DROP TABLE vault.wiki_aliases;

-- migrate:down
CREATE TABLE vault.wiki_aliases (
  old_id         uuid PRIMARY KEY,
  space_id       uuid NOT NULL,
  new_id         uuid NOT NULL REFERENCES vault.wikis(node_id) ON DELETE CASCADE,
  change_set_id  uuid REFERENCES vault.change_sets(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wiki_aliases_new        ON vault.wiki_aliases (new_id);
CREATE INDEX wiki_aliases_change_set ON vault.wiki_aliases (change_set_id);
