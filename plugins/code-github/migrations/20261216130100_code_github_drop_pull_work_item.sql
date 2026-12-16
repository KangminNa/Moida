-- migrate:up
-- 일감을 지우며 PR의 일감 칸도 지운다 (2026-12-16 R5)
ALTER TABLE code_github.pulls DROP COLUMN work_item_id;

-- migrate:down
ALTER TABLE code_github.pulls ADD COLUMN work_item_id uuid;
