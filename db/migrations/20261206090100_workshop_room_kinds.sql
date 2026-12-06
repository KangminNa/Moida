-- migrate:up

-- C 프로젝트와 작업 (docs/작업장.md 17장): 작업 종류 디자인 · 코드 · 브라우저. 옛 blog는 값으로 남긴다 (새로 만들지 않음, C-D2).
-- 브라우저 작업의 사이트는 browser-tabs의 사이트 id (값만). 코드 작업은 프로젝트가 있어야 한다
ALTER TABLE workshop.rooms DROP CONSTRAINT rooms_kind_check;
ALTER TABLE workshop.rooms
  ADD CONSTRAINT rooms_kind_check CHECK (kind IN ('blog', 'design', 'code', 'browser')),
  ADD COLUMN site_id uuid,
  ADD CONSTRAINT rooms_site CHECK (site_id IS NULL OR kind = 'browser'),
  ADD CONSTRAINT rooms_code_project CHECK (kind <> 'code' OR project_id IS NOT NULL);

-- 결과물 link: 코드 작업의 PR · 미리 보기 · 브랜치 (C-D5). 버전 하나 = 주소 하나와 그때의 상태
ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft', 'penpot', 'card', 'link'));
ALTER TABLE workshop.item_versions
  ADD COLUMN link jsonb CHECK (jsonb_typeof(link) = 'object' AND octet_length(link::text) <= 2500);
ALTER TABLE workshop.item_versions DROP CONSTRAINT item_versions_content;
ALTER TABLE workshop.item_versions
  ADD CONSTRAINT item_versions_content CHECK (
    CASE
      WHEN link IS NOT NULL THEN body IS NULL AND blob_hash IS NULL AND source_blob_hash IS NULL AND penpot_revn IS NULL
      WHEN source_blob_hash IS NULL THEN (body IS NULL) <> (blob_hash IS NULL) AND penpot_revn IS NULL
      ELSE body IS NULL AND penpot_revn IS NOT NULL
    END
  );

-- migrate:down
ALTER TABLE workshop.item_versions DROP CONSTRAINT item_versions_content;
ALTER TABLE workshop.item_versions
  ADD CONSTRAINT item_versions_content CHECK (
    CASE WHEN source_blob_hash IS NULL
      THEN (body IS NULL) <> (blob_hash IS NULL) AND penpot_revn IS NULL
      ELSE body IS NULL AND penpot_revn IS NOT NULL
    END
  );
ALTER TABLE workshop.item_versions DROP COLUMN link;
ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft', 'penpot', 'card'));
ALTER TABLE workshop.rooms
  DROP CONSTRAINT rooms_code_project,
  DROP CONSTRAINT rooms_site,
  DROP COLUMN site_id;
ALTER TABLE workshop.rooms DROP CONSTRAINT rooms_kind_check;
ALTER TABLE workshop.rooms ADD CONSTRAINT rooms_kind_check CHECK (kind IN ('blog', 'design'));
