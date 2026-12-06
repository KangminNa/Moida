-- migrate:up
-- 콘솔 K2c (docs/작업장.md 19.4): AI 사본을 본 파일로 적용 (교체). 사본 줄은 지우지 않고 적용함으로 닫는다.
-- 결과물마다 하나였던 사본을 "적용하지 않은 사본은 결과물마다 하나"로 (적용 기록은 쌓인다)
ALTER TABLE workshop.design_files
  ADD COLUMN applied_at timestamptz,
  ADD COLUMN applied_by_kind text CHECK (applied_by_kind IN ('owner', 'member')),
  ADD COLUMN applied_by_id uuid,
  ADD COLUMN replaced_file_id uuid,
  ADD CONSTRAINT design_files_applied CHECK (
    (applied_at IS NULL) = (applied_by_kind IS NULL)
    AND (applied_at IS NULL) = (replaced_file_id IS NULL)
  ),
  DROP CONSTRAINT design_files_item_id_key;
CREATE UNIQUE INDEX design_files_live ON workshop.design_files (item_id) WHERE applied_at IS NULL;

-- migrate:down
DROP INDEX workshop.design_files_live;
DELETE FROM workshop.design_files WHERE applied_at IS NOT NULL;
ALTER TABLE workshop.design_files
  DROP CONSTRAINT design_files_applied,
  DROP COLUMN applied_at,
  DROP COLUMN applied_by_kind,
  DROP COLUMN applied_by_id,
  DROP COLUMN replaced_file_id,
  ADD CONSTRAINT design_files_item_id_key UNIQUE (item_id);
