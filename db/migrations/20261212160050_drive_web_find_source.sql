-- migrate:up
-- 찾기를 프로젝트로 정리하면 찾기 문서를 프로젝트 폴더에 비춘다 (원본 종류 web_find, id는 줄의 첫 찾기)
ALTER TABLE drive.file_sources DROP CONSTRAINT file_sources_source_kind_check;
ALTER TABLE drive.file_sources ADD CONSTRAINT file_sources_source_kind_check
  CHECK (source_kind IN ('output', 'room_item', 'web_find'));

-- migrate:down
ALTER TABLE drive.file_sources DROP CONSTRAINT file_sources_source_kind_check;
ALTER TABLE drive.file_sources ADD CONSTRAINT file_sources_source_kind_check
  CHECK (source_kind IN ('output', 'room_item'));
