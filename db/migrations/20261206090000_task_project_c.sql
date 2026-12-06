-- migrate:up

-- C 프로젝트와 작업 (docs/작업장.md 17장). 프로젝트 종류에 plain(저장소 없음) · newsletter(공간마다 하나, 서버가 켤 때 만든다).
-- 데이터는 search 그대로 (원칙 4 · 10): 뉴스레터 프로젝트는 화면의 묶음일 뿐 search의 표를 가리키지 않는다
ALTER TABLE task.projects DROP CONSTRAINT projects_kind_check;
ALTER TABLE task.projects
  ADD CONSTRAINT projects_kind_check CHECK (kind IN ('repo', 'app', 'plain', 'newsletter'));
CREATE UNIQUE INDEX projects_newsletter ON task.projects (space_id)
  WHERE kind = 'newsletter' AND archived_at IS NULL;

-- 자동화를 프로젝트 · 작업에 묶는다 (값만, 외래키 없음: 작업은 workshop의 것). 프로젝트 화면의 자동화 탭이 project_id로 거른다
ALTER TABLE task.schedules
  ADD COLUMN project_id uuid,
  ADD COLUMN room_id uuid;
CREATE INDEX schedules_project ON task.schedules (space_id, project_id) WHERE project_id IS NOT NULL;

-- 코드 작업 하나 = 일감 하나 (C-D1): workshop.room.opened를 받아 만든다. 작업마다 하나
ALTER TABLE task.work_items ADD COLUMN room_id uuid;
CREATE UNIQUE INDEX work_items_room ON task.work_items (room_id) WHERE room_id IS NOT NULL;

-- migrate:down
DROP INDEX task.work_items_room;
ALTER TABLE task.work_items DROP COLUMN room_id;
DROP INDEX task.schedules_project;
ALTER TABLE task.schedules DROP COLUMN room_id, DROP COLUMN project_id;
DROP INDEX task.projects_newsletter;
ALTER TABLE task.projects DROP CONSTRAINT projects_kind_check;
ALTER TABLE task.projects ADD CONSTRAINT projects_kind_check CHECK (kind IN ('repo', 'app'));
