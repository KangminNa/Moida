-- migrate:up
-- 작업 폴더 (L1 2026-12-20, docs/허브.md 5k장): 대화가 고른 컴퓨터의 폴더 하나에서 그 앱의 Moda가 일한다.
-- 경로는 권한의 대상과 같은 모양(절대 경로, / 로 끝나지 않음). 대상 컴퓨터가 없으면(서버) 폴더도 없다
ALTER TABLE task.chats ADD COLUMN work_dir text;
ALTER TABLE task.chats ADD CONSTRAINT chats_work_dir_needs_hub
  CHECK (work_dir IS NULL OR (target_hub_id IS NOT NULL AND length(work_dir) BETWEEN 1 AND 500));

-- migrate:down
ALTER TABLE task.chats DROP CONSTRAINT chats_work_dir_needs_hub;
ALTER TABLE task.chats DROP COLUMN work_dir;
