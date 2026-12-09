-- migrate:up

-- 판단 기록 (2026-12-09, 사용자 "Moda가 성장하고 기록이 남고"): Moda와 역할 에이전트의 판단 한 줄. 추가만 한다 (원칙 2).
-- 맡기기 · Moda의 승인 · 요청 끝내기는 서버가 그 동작과 같은 트랜잭션에서 남기고, 나머지는 에이전트가 decision_note로 남긴다.
-- 대화 · 작업 · 에이전트는 값만 둔다: 기록을 지워도 판단은 남는다
CREATE TABLE task.decisions (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  chat_id uuid,
  task_id uuid,
  agent_id uuid,
  kind text NOT NULL CHECK (kind IN ('delegate', 'approve', 'stop', 'note')),
  code text NOT NULL,
  -- 정한 것과 버린 안 (모양은 종류마다, Decision)
  choice jsonb NOT NULL DEFAULT '{}'::jsonb,
  rejected jsonb NOT NULL DEFAULT '[]'::jsonb,
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT decisions_code_check CHECK (code ~ '^[a-z][a-z0-9_]{0,59}$')
);
CREATE TRIGGER decisions_append_only BEFORE UPDATE OR DELETE ON task.decisions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
-- 요청의 판단에 점수 붙이기 · 대화의 판단 읽기
CREATE INDEX decisions_chat ON task.decisions (chat_id, created_at) WHERE chat_id IS NOT NULL;
-- decisions 도구: 공간의 최근 판단
CREATE INDEX decisions_recent ON task.decisions (space_id, created_at DESC);

-- 판단의 결과 점수: 판단 줄은 고치지 않고 점수를 따로 붙인다 (검토 점수 · 관리자)
CREATE TABLE task.decision_outcomes (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  decision_id uuid NOT NULL REFERENCES task.decisions (id),
  score smallint CHECK (score BETWEEN 0 AND 100),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  source text NOT NULL CHECK (source IN ('review', 'owner')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER decision_outcomes_append_only BEFORE UPDATE OR DELETE ON task.decision_outcomes
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
CREATE INDEX decision_outcomes_decision ON task.decision_outcomes (decision_id);

-- 대화 멈춤 (2026-12-09, 사용자 "작업을 중간에 멈출 수 있게"): 관리자가 멈춘 구간 하나가 한 줄. 열린 줄은 대화마다 하나.
-- 멈춘 동안 그 대화의 일은 빌려주지 않고, 도는 일 · 대기열의 일은 waiting paused로 둔다. 요청 시간은 멈춘 동안에도 흐른다
CREATE TABLE task.chat_pauses (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  chat_id uuid NOT NULL REFERENCES task.chats (id),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_how text CHECK (ended_how IN ('resumed', 'stopped')),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT chat_pauses_end_check CHECK ((ended_at IS NULL) = (ended_how IS NULL))
);
CREATE UNIQUE INDEX chat_pauses_open ON task.chat_pauses (chat_id) WHERE ended_at IS NULL;

ALTER TABLE task.tasks DROP CONSTRAINT tasks_wait_reason_check;
ALTER TABLE task.tasks ADD CONSTRAINT tasks_wait_reason_check
  CHECK (wait_reason IN ('approval', 'subtasks', 'lead', 'paused'));

-- migrate:down

UPDATE task.tasks SET status = 'queued', wait_reason = NULL WHERE wait_reason = 'paused';
ALTER TABLE task.tasks DROP CONSTRAINT tasks_wait_reason_check;
ALTER TABLE task.tasks ADD CONSTRAINT tasks_wait_reason_check
  CHECK ((wait_reason = ANY (ARRAY['approval'::text, 'subtasks'::text, 'lead'::text])));
DROP TABLE task.chat_pauses;
DROP TABLE task.decision_outcomes;
DROP TABLE task.decisions;
