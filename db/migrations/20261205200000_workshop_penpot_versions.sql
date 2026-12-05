-- migrate:up

-- 작업장 W2d (docs/작업장.md 13.8): Penpot 파일을 Moida 버전으로 가져온다.
-- 결과물 종류 penpot = Penpot 파일 하나 (작업 안에서 파일 id 하나에 결과물 하나)
ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft', 'penpot')),
  ADD COLUMN penpot_file_id uuid,
  ADD CONSTRAINT items_penpot CHECK ((kind = 'penpot') = (penpot_file_id IS NOT NULL));
CREATE UNIQUE INDEX items_penpot_file ON workshop.items (room_id, penpot_file_id)
  WHERE penpot_file_id IS NOT NULL;

-- 버전 하나 = Penpot 파일의 revn 하나: .penpot 묶음(source_blob_hash, 그림까지 담음) + 미리 보기 PNG(blob_hash, 없을 수 있음).
-- 한도는 bytes + source_bytes를 센다
ALTER TABLE workshop.item_versions DROP CONSTRAINT item_versions_content;
ALTER TABLE workshop.item_versions
  ADD COLUMN source_blob_hash text CHECK (source_blob_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN source_bytes bigint NOT NULL DEFAULT 0 CHECK (source_bytes >= 0),
  ADD COLUMN penpot_revn integer CHECK (penpot_revn >= 0),
  ADD CONSTRAINT item_versions_content CHECK (
    CASE WHEN source_blob_hash IS NULL
      THEN (body IS NULL) <> (blob_hash IS NULL) AND penpot_revn IS NULL
      ELSE body IS NULL AND penpot_revn IS NOT NULL
    END
  );

-- migrate:down
ALTER TABLE workshop.item_versions DROP CONSTRAINT item_versions_content;
ALTER TABLE workshop.item_versions
  DROP COLUMN penpot_revn, DROP COLUMN source_bytes, DROP COLUMN source_blob_hash,
  ADD CONSTRAINT item_versions_content CHECK ((body IS NULL) <> (blob_hash IS NULL));
DROP INDEX workshop.items_penpot_file;
ALTER TABLE workshop.items DROP CONSTRAINT items_penpot, DROP COLUMN penpot_file_id;
ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft'));
