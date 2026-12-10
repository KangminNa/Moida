-- migrate:up
-- 프로젝트 도구 (2026-12-10, 맡기면 끝까지 B): 막힌 일을 풀려고 에이전트가 칸 안에서 만든 작은 스크립트.
-- 프로젝트마다 이름이 하나이고, 고치면 판을 더한다 (판은 추가만, 원칙 2). 지우기는 관리자가 한다 (deleted_at)
CREATE TABLE task.project_tools (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES task.projects(id),
  name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 300),
  run text NOT NULL CHECK (char_length(run) BETWEEN 1 AND 300 AND run !~ '[\r\n]'),
  files jsonb NOT NULL CHECK (jsonb_typeof(files) = 'object'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  made_by_task uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX project_tools_name ON task.project_tools (project_id, name) WHERE deleted_at IS NULL;
CREATE INDEX project_tools_project ON task.project_tools (project_id) WHERE deleted_at IS NULL;

CREATE TABLE task.project_tool_revisions (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  tool_id uuid NOT NULL REFERENCES task.project_tools(id),
  revision integer NOT NULL CHECK (revision > 0),
  description text NOT NULL,
  run text NOT NULL,
  files jsonb NOT NULL CHECK (jsonb_typeof(files) = 'object'),
  task_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_tool_revisions_number UNIQUE (tool_id, revision)
);
CREATE TRIGGER project_tool_revisions_append_only BEFORE DELETE OR UPDATE ON task.project_tool_revisions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE task.project_tool_revisions;
DROP TABLE task.project_tools;
