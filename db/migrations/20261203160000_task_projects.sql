-- migrate:up

-- 프로젝트 (docs/운영.md 13.2, P1): 소프트웨어 하나의 작업 단위. 저장소 프로젝트(repo)와 앱 프로젝트(app).
-- repo_id · app_id는 다른 모듈(코드 플러그인 · app 모듈)의 id를 값으로만 둔다 (외래키 없음)
CREATE TABLE task.projects (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('repo', 'app')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) BETWEEN 2 AND 30),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  repo_id uuid,
  app_id uuid,
  map text NOT NULL DEFAULT '' CHECK (char_length(map) <= 20000),
  stack text[] NOT NULL DEFAULT '{}' CHECK (cardinality(stack) <= 12),
  commands jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(commands) = 'object'),
  deploy text NOT NULL DEFAULT 'none' CHECK (deploy IN ('none', 'ci', 'moida_app')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT projects_app_kind CHECK ((kind = 'app') = (app_id IS NOT NULL))
);
CREATE UNIQUE INDEX projects_slug_live ON task.projects (space_id, slug) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX projects_app ON task.projects (app_id) WHERE app_id IS NOT NULL;
CREATE INDEX projects_space ON task.projects (space_id, created_at);

-- 이미 있는 앱마다 앱 프로젝트 하나 (그 뒤는 이벤트 app.app.changed로 맞춘다).
-- 다른 모듈의 표를 읽는 것은 이 한 번의 옮기기뿐이다 (값만 복사, 외래키 없음)
INSERT INTO task.projects (space_id, kind, name, slug, app_id, deploy)
SELECT a.space_id, 'app', left(a.name, 60), a.slug, a.id, 'moida_app'
FROM app.apps a
WHERE char_length(a.name) >= 1
  AND a.slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  AND char_length(a.slug) BETWEEN 2 AND 30;

-- 대화의 프로젝트 (그 대화의 일은 프로젝트 지도를 지시문에 싣는다)
ALTER TABLE task.chats ADD COLUMN project_id uuid REFERENCES task.projects (id);
CREATE INDEX chats_project_id ON task.chats (project_id) WHERE project_id IS NOT NULL;

-- migrate:down
DROP INDEX task.chats_project_id;
ALTER TABLE task.chats DROP COLUMN project_id;
DROP TABLE task.projects;
