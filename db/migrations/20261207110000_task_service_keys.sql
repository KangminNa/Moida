-- migrate:up

-- 바깥 연결 (docs/바깥연결.md, 2026-12-07): 관리자가 만든 바깥 서비스(내가 따로 배포한 뉴스레터 서버 등)가
-- 프로젝트 하나에 묶인 키로 Moda 에이전트에게 일을 맡긴다. 키의 원문은 만든 응답에 한 번, 여기에는 sha256만.
-- 지우지 않고 끊는다 (revoked_at). 웹훅 서명 비밀은 저장하지 않고 서버 키에서 키마다 만든다 (SecretBox.derive)
CREATE TABLE task.service_keys (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES task.projects (id),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  token_hash text NOT NULL CHECK (char_length(token_hash) = 64),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  -- 결과를 알릴 주소 (https만, 서버가 내부망을 막는다)
  webhook_url text CHECK (char_length(webhook_url) BETWEEN 9 AND 500),
  -- 이번 달(UTC) 쓸 수 있는 돈 (USD micros). 넘으면 새 요청을 402로 받지 않는다
  budget_micros bigint NOT NULL CHECK (budget_micros BETWEEN 0 AND 1000000000),
  -- 한 번에 도는 요청 수와 기다릴 수 있는 요청 수 (큐)
  concurrency integer NOT NULL DEFAULT 1 CHECK (concurrency BETWEEN 1 AND 3),
  queue_max integer NOT NULL DEFAULT 100 CHECK (queue_max BETWEEN 1 AND 500),
  last_used_at timestamptz,
  revoked_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX service_keys_token ON task.service_keys (token_hash);
CREATE UNIQUE INDEX service_keys_once ON task.service_keys (space_id, request_id);
CREATE INDEX service_keys_project ON task.service_keys (project_id) WHERE revoked_at IS NULL;

-- 바깥 요청 하나 (큐의 한 줄): 키마다 만든 차례로 concurrency개씩 대화 하나를 열어 돈다.
-- 같은 키 · 같은 request_id는 한 줄 (본문이 다르면 409, body_hash로 견준다)
CREATE TABLE task.service_runs (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  key_id uuid NOT NULL REFERENCES task.service_keys (id),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  body_hash text NOT NULL CHECK (char_length(body_hash) = 64),
  label text CHECK (char_length(label) BETWEEN 1 AND 60),
  instruction text NOT NULL CHECK (char_length(instruction) BETWEEN 1 AND 8000),
  -- 바깥 서비스가 함께 보낸 자료 (JSON, 64KB까지)
  input jsonb,
  -- 답의 모양: text(글) · json(JSON 하나)
  format text NOT NULL DEFAULT 'text' CHECK (format IN ('text', 'json')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled', 'expired')),
  chat_id uuid REFERENCES task.chats (id),
  -- 끝난 답: 글과 (json이면) 읽은 값, 실패면 까닭
  result_text text,
  result_json jsonb,
  error text CHECK (char_length(error) <= 300),
  cost_micros bigint,
  started_at timestamptz,
  finished_at timestamptz,
  -- 웹훅을 보낸 때 (보내지 않는 키면 비어 있다)
  notified_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_runs_running CHECK (status <> 'running' OR (started_at IS NOT NULL AND chat_id IS NOT NULL)),
  CONSTRAINT service_runs_finished CHECK ((status IN ('queued', 'running')) = (finished_at IS NULL))
);
CREATE UNIQUE INDEX service_runs_once ON task.service_runs (key_id, request_id);
CREATE INDEX service_runs_queue ON task.service_runs (key_id, created_at) WHERE status IN ('queued', 'running');
CREATE UNIQUE INDEX service_runs_chat ON task.service_runs (chat_id) WHERE chat_id IS NOT NULL;

-- 바깥 요청이 연 대화: 콘솔 대화 목록에서 빼고, API 키 엔진으로만 · 좁힌 도구로 돈다
ALTER TABLE task.chats ADD COLUMN service_key_id uuid REFERENCES task.service_keys (id);

-- migrate:down
ALTER TABLE task.chats DROP COLUMN service_key_id;
DROP TABLE task.service_runs;
DROP TABLE task.service_keys;
