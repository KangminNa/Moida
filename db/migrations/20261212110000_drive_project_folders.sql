-- migrate:up
-- 프로젝트 폴더 F1 (2026-12-12, docs/기획서.md 결정): 이제 프로젝트를 만들면 서버가 그 프로젝트의 폴더 하나와 하위 폴더 다섯을 만든다
-- (drive `ProjectFolderHandler`). 이미 있는 프로젝트(보관하지 않은 것)는 여기서 한 번 채운다. 규칙은 서버와 같다:
-- 살아 있는 프로젝트 폴더가 있거나 예전에 만든 요청 id(project:<id>)가 있으면 건너뛰고, 맨 위 이름이 겹치면 " · 프로젝트", " · 프로젝트 2" …
-- 데이터 옮기기라 task.projects를 읽기만 한다 (모듈 사이 외래키는 두지 않는다)
DO $$
DECLARE
  p record;
  base text;
  short text;
  candidate text;
  chosen text;
  top_id uuid;
  kinds text[][] := ARRAY[['docs', '문서'], ['design', '디자인'], ['code', '코드'], ['video', '영상'], ['other', '기타']];
  i int;
BEGIN
  FOR p IN
    SELECT pr.id, pr.space_id, pr.name FROM task.projects pr
    WHERE pr.archived_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM drive.folders f
        WHERE f.space_id = pr.space_id AND f.project_id = pr.id AND f.deleted_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM drive.folders f
        WHERE f.space_id = pr.space_id AND f.request_id = 'project:' || pr.id::text)
    ORDER BY pr.created_at, pr.id
  LOOP
    base := btrim(regexp_replace(normalize(p.name, NFC), '[/\\]', '-', 'g'));
    IF base = '' OR char_length(base) > 120 THEN base := '프로젝트'; END IF;
    short := btrim(left(base, 120 - char_length(' · 프로젝트') - 3));
    chosen := NULL;
    FOREACH candidate IN ARRAY ARRAY[base, short || ' · 프로젝트', short || ' · 프로젝트 2', short || ' · 프로젝트 3',
      short || ' · 프로젝트 4', short || ' · 프로젝트 5']
    LOOP
      IF NOT EXISTS (SELECT 1 FROM drive.folders f
        WHERE f.space_id = p.space_id AND f.parent_id IS NULL AND f.deleted_at IS NULL
          AND lower(f.name) = lower(candidate)) THEN
        chosen := candidate;
        EXIT;
      END IF;
    END LOOP;
    CONTINUE WHEN chosen IS NULL;

    INSERT INTO drive.folders (space_id, request_id, parent_id, name, project_id)
    VALUES (p.space_id, 'project:' || p.id::text, NULL, chosen, p.id)
    RETURNING id INTO top_id;
    FOR i IN 1 .. array_length(kinds, 1) LOOP
      INSERT INTO drive.folders (space_id, request_id, parent_id, name)
      VALUES (p.space_id, 'project:' || p.id::text || ':' || kinds[i][1], top_id, kinds[i][2]);
    END LOOP;
  END LOOP;
END
$$;

-- migrate:down
-- 되돌리면 안이 빈 하위 폴더 · 맨 위 폴더만 지운다 (관리자가 파일을 넣은 폴더는 남긴다)
DELETE FROM drive.folders f
WHERE f.request_id LIKE 'project:%:%'
  AND NOT EXISTS (SELECT 1 FROM drive.files x WHERE x.folder_id = f.id)
  AND NOT EXISTS (SELECT 1 FROM drive.folders c WHERE c.parent_id = f.id);
DELETE FROM drive.folders f
WHERE f.request_id ~ '^project:[0-9a-f-]+$'
  AND NOT EXISTS (SELECT 1 FROM drive.files x WHERE x.folder_id = f.id)
  AND NOT EXISTS (SELECT 1 FROM drive.folders c WHERE c.parent_id = f.id);
