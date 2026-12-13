-- migrate:up
-- 스스로 고치기 (2026-12-12): Moida 저장소를 이어 둔 프로젝트 하나에 표시한다.
-- 표시한 프로젝트가 있으면 서버가 모은 오류(platform.error_marks)를 Moda 에이전트의 고치기 일(self_fix)로 그 프로젝트에 맡긴다
ALTER TABLE task.projects ADD COLUMN self_fix boolean NOT NULL DEFAULT false;
-- 공간마다 하나 (보관한 것은 세지 않는다)
CREATE UNIQUE INDEX projects_self_fix ON task.projects (space_id) WHERE self_fix AND archived_at IS NULL;

-- migrate:down
DROP INDEX task.projects_self_fix;
ALTER TABLE task.projects DROP COLUMN self_fix;
