-- migrate:up

-- 에이전트 훅 (docs/운영.md D28 · 13.5 P5): 일의 네 지점(on_start · before_tool · after_change · before_finish)에 거는 선언.
-- 출처마다 한 줄: moida(Moida 전체, project_id 없음) · project(프로젝트 설정) · repo(저장소의 .moida/hooks.json을 러너가 읽어 알린 것).
-- hooks는 선언만 담는다 (서버는 실행하지 않는다, 원칙 6): 명령은 러너가 일의 칸 안에서, before_tool은 서버가 조건으로만 판단한다
CREATE TABLE task.hook_sets (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid REFERENCES task.projects (id),
  source text NOT NULL CHECK (source IN ('moida', 'project', 'repo')),
  hooks jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(hooks) = 'object' AND octet_length(hooks::text) <= 32768),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hook_sets_scope CHECK ((source = 'moida') = (project_id IS NULL))
);
CREATE UNIQUE INDEX hook_sets_moida ON task.hook_sets (space_id) WHERE project_id IS NULL;
CREATE UNIQUE INDEX hook_sets_project ON task.hook_sets (project_id, source) WHERE project_id IS NOT NULL;

-- before_tool 훅이 막거나 승인을 올린 기록 (프로젝트 화면의 최근 막힘). 지우지 않고 쌓기만 한다
CREATE TABLE task.hook_blocks (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid REFERENCES task.projects (id),
  task_id uuid NOT NULL REFERENCES task.tasks (id),
  tool text NOT NULL CHECK (char_length(tool) BETWEEN 1 AND 100),
  action text NOT NULL CHECK (action IN ('block', 'ask')),
  source text NOT NULL CHECK (source IN ('moida', 'project', 'repo')),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hook_blocks_project ON task.hook_blocks (space_id, project_id, created_at DESC);
CREATE INDEX hook_blocks_task ON task.hook_blocks (task_id);

-- migrate:down
DROP TABLE task.hook_blocks;
DROP TABLE task.hook_sets;
