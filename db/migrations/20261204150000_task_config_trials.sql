-- migrate:up

-- 설정 견주기 (docs/운영.md 13.5 P7 · D27): 엔진 · 모델 · 커넥터 · 지시문 틀 하나를 바꿨을 때 골든 일로 지금 설정과 견준다.
-- proposed(제안) → running(관리자 승인 뒤 골든 실행) → piloting(이기면 20% 시범) → won(반영 대기) → adopted(관리자가 반영) / dropped.
-- 엔진 · 모델 · 커넥터는 agent_id의 설정을, prompt는 공간의 지시문 틀(moida-runner) 버전을 바꾼다 (candidate = 버전 번호)
CREATE TABLE task.config_trials (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('engine', 'model', 'connector', 'prompt')),
  agent_id uuid REFERENCES task.agents (id),
  candidate text NOT NULL CHECK (char_length(candidate) BETWEEN 1 AND 120),
  current text NOT NULL DEFAULT '' CHECK (char_length(current) <= 120),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
  proposed_by text NOT NULL CHECK (proposed_by IN ('ai', 'owner')),
  source_task_id uuid REFERENCES task.tasks (id),
  status text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'running', 'piloting', 'won', 'adopted', 'dropped')),
  cost_margin integer NOT NULL DEFAULT 20 CHECK (cost_margin BETWEEN 0 AND 200),
  result jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 8192),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  started_at timestamptz,
  pilot_started_at timestamptz,
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT config_trials_agent CHECK ((kind = 'prompt') = (agent_id IS NULL)),
  CONSTRAINT config_trials_decided CHECK ((status IN ('adopted', 'dropped')) = (decided_at IS NOT NULL))
);
-- 견주기 화면의 목록 (최근 것부터)
CREATE INDEX config_trials_space ON task.config_trials (space_id, created_at DESC);
-- 일을 빌려 줄 때 시범 중인 견주기를 찾는다 (lease마다)
CREATE INDEX config_trials_live ON task.config_trials (space_id) WHERE status IN ('running', 'piloting');
-- 같은 대상 · 같은 후보의 열린 견주기는 하나만
CREATE UNIQUE INDEX config_trials_open ON task.config_trials
  (space_id, kind, coalesce(agent_id, '00000000-0000-0000-0000-000000000000'::uuid), candidate)
  WHERE status IN ('proposed', 'running', 'piloting', 'won');

-- 관리자가 바깥 스킬을 주소로 들인 초안: 일 · 에이전트 없이 source_url만 있다 (13.5 P7)
ALTER TABLE task.skill_drafts ALTER COLUMN task_id DROP NOT NULL;
ALTER TABLE task.skill_drafts ALTER COLUMN agent_id DROP NOT NULL;
ALTER TABLE task.skill_drafts ADD CONSTRAINT skill_drafts_imported
  CHECK ((task_id IS NULL) = (agent_id IS NULL) AND (task_id IS NOT NULL OR source_url IS NOT NULL));

-- migrate:down
ALTER TABLE task.skill_drafts DROP CONSTRAINT skill_drafts_imported;
DELETE FROM task.skill_drafts WHERE task_id IS NULL;
ALTER TABLE task.skill_drafts ALTER COLUMN agent_id SET NOT NULL;
ALTER TABLE task.skill_drafts ALTER COLUMN task_id SET NOT NULL;
DROP TABLE task.config_trials;
