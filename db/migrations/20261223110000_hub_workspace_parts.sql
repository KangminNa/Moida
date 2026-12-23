-- migrate:up
-- 나눠 맡기기 O4a (docs/허브.md 5s): 나눈 일마다 사본 하나를 두고, 끝나면 앱이 세션의 사본(parent_id)에 합친다.
-- task_id는 task 모듈의 id를 값으로만. 합치기의 자리는 줄마다 하나: 마지막 결과만 든다 (지난 것은 git 브랜치에 남는다)
ALTER TABLE hub.workspaces ADD COLUMN task_id uuid;
ALTER TABLE hub.workspaces ADD COLUMN parent_id uuid REFERENCES hub.workspaces(id);
-- waiting 앱이 합치기를 기다림 · checking 확인만 기다림 · merged 합침 · conflict 충돌 · none 바뀐 것 없음 · left 합치지 않고 남김 · failed 합치지 못함
ALTER TABLE hub.workspaces ADD COLUMN merge text
  CHECK (merge IN ('waiting', 'checking', 'merged', 'conflict', 'none', 'left', 'failed'));
-- 충돌한 파일 (20개까지)
ALTER TABLE hub.workspaces ADD COLUMN merge_files text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(merge_files) <= 20);
ALTER TABLE hub.workspaces ADD CONSTRAINT workspaces_part CHECK ((task_id IS NULL) = (parent_id IS NULL));
ALTER TABLE hub.workspaces ADD CONSTRAINT workspaces_merge_part CHECK (merge IS NULL OR parent_id IS NOT NULL);
CREATE INDEX workspaces_parent ON hub.workspaces (parent_id) WHERE parent_id IS NOT NULL;

-- 합치는 중인 폴더의 일은 빌려주지 않는다: 그런 나눈 일만 찾는 색인
CREATE INDEX tasks_part_gathering ON task.tasks (runs_on)
  WHERE payload->'part'->>'merge' IN ('waiting', 'checking');

-- migrate:down
DROP INDEX task.tasks_part_gathering;
DROP INDEX hub.workspaces_parent;
ALTER TABLE hub.workspaces DROP CONSTRAINT workspaces_merge_part;
ALTER TABLE hub.workspaces DROP CONSTRAINT workspaces_part;
ALTER TABLE hub.workspaces DROP COLUMN merge_files;
ALTER TABLE hub.workspaces DROP COLUMN merge;
ALTER TABLE hub.workspaces DROP COLUMN parent_id;
ALTER TABLE hub.workspaces DROP COLUMN task_id;
