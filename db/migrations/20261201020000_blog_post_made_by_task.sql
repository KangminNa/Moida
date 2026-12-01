-- migrate:up
-- AI가 처음 만든 글의 작업 (2026-12-01, 기획서 결정 기록 "초안만 쌓이고 발행 승인이 안 오른다"): 받을 것이 빠져 다시 맡긴
-- 회차가 앞 회차의 초안을 새로 만들지 않고 그 글을 고치게, task가 Lookups 'task-drafts'로 그 대화의 일이 만든 초안을 묻는다.
-- task의 작업 id를 값으로만 둔다 (모듈 사이 외래키 없음). 사람이 만든 글 · 이 전의 글은 null
ALTER TABLE blog.posts ADD COLUMN made_by_task uuid;
CREATE INDEX posts_made_by_task ON blog.posts (made_by_task) WHERE made_by_task IS NOT NULL;

-- migrate:down
DROP INDEX blog.posts_made_by_task;
ALTER TABLE blog.posts DROP COLUMN made_by_task;
