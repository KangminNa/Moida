-- migrate:up
-- 프로젝트를 대화 묶음 + 이어 둔 저장소 + 폴더로 줄인다 (2026-12-16 R5, 기획서 결정).
-- 일감 · 일감 설계서와 프로젝트의 종류 · 앱 · 배포 칸을 지운다. 지우기 전에 백업 zip을 받는다 (원칙 2의 예외).
-- 일감을 가리키던 일(payload.work_item_id)은 그대로 돈다: 그 칸을 읽는 곳이 없다.
-- 일감의 배포 · 설계서 설정 바꾸기 승인은 받을 곳이 없어 취소한다.

UPDATE task.approvals SET status = 'cancelled', decided_at = now(), version = version + 1
WHERE status IN ('pending', 'revision_requested')
  AND action = 'task.setting.change'
  AND payload ->> 'setting' IN ('work_item', 'work_item_spec');

DELETE FROM platform.outbox WHERE topic = 'task.work_item.changed';

DROP TABLE task.work_item_specs;
DROP TABLE task.work_items;
DROP INDEX task.tasks_work_item;

DROP INDEX task.projects_app;
ALTER TABLE task.projects DROP COLUMN kind;
ALTER TABLE task.projects DROP COLUMN app_id;
ALTER TABLE task.projects DROP COLUMN deploy;

-- migrate:down
-- 칸과 표를 빈 채로 되살린다. 지운 데이터는 돌아오지 않는다 (백업 zip으로 복원)

CREATE INDEX tasks_work_item ON task.tasks ((payload ->> 'work_item_id'));

ALTER TABLE task.projects ADD COLUMN kind text NOT NULL DEFAULT 'plain';
UPDATE task.projects SET kind = 'repo' WHERE repo_id IS NOT NULL;
ALTER TABLE task.projects ALTER COLUMN kind DROP DEFAULT;
ALTER TABLE task.projects
  ADD CONSTRAINT projects_kind_check CHECK (kind IN ('repo', 'app', 'plain', 'newsletter'));
ALTER TABLE task.projects ADD COLUMN app_id uuid;
ALTER TABLE task.projects ADD CONSTRAINT projects_app_kind CHECK ((kind = 'app') = (app_id IS NOT NULL));
CREATE UNIQUE INDEX projects_app ON task.projects (app_id) WHERE app_id IS NOT NULL;
ALTER TABLE task.projects ADD COLUMN deploy text NOT NULL DEFAULT 'none'
  CONSTRAINT projects_deploy_check CHECK (deploy IN ('none', 'ci', 'moida_app'));

CREATE TABLE task.work_items (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES task.projects (id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('feature', 'bug', 'design', 'refactor', 'chore')),
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'active', 'review', 'done', 'dropped')),
  stage text CHECK (stage IN ('plan', 'design', 'architect', 'build', 'test', 'review', 'ship')),
  stages text[] NOT NULL DEFAULT '{}' CHECK (cardinality(stages) <= 7
    AND stages <@ ARRAY['plan', 'design', 'architect', 'build', 'test', 'review', 'ship']),
  stages_by text CHECK (stages_by IN ('owner', 'agent')),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  done_when text[] NOT NULL DEFAULT '{}' CHECK (cardinality(done_when) <= 10),
  chat_id uuid REFERENCES task.chats (id),
  issue_url text CHECK (issue_url IS NULL OR (issue_url ~ '^https://' AND char_length(issue_url) <= 500)),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  design_output_id uuid,
  CONSTRAINT work_items_active_stage CHECK (status <> 'active' OR stage IS NOT NULL),
  CONSTRAINT work_items_closed CHECK ((status IN ('done', 'dropped')) = (closed_at IS NOT NULL))
);
CREATE INDEX work_items_project ON task.work_items (project_id, updated_at DESC);
CREATE INDEX work_items_space_open ON task.work_items (space_id, updated_at DESC)
  WHERE status IN ('waiting', 'active', 'review');

CREATE TABLE task.work_item_specs (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  work_item_id uuid NOT NULL REFERENCES task.work_items (id),
  revision integer NOT NULL CHECK (revision >= 1),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  by text NOT NULL CHECK (by IN ('owner', 'agent')),
  task_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_item_specs_revision UNIQUE (work_item_id, revision)
);
CREATE TRIGGER work_item_specs_append_only BEFORE UPDATE OR DELETE ON task.work_item_specs
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
