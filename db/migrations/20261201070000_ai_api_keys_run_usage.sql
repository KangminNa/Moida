-- migrate:up
-- API 키 로그인 · 비용 보기 (2026-12-01, 기획서 결정).
-- 로그인 방식: 구독 로그인(setup-token · auth.json)과 API 키(Anthropic · OpenAI · Gemini). 도구마다 로그인은 하나라 방식은 그 줄의 칸이다.
-- Gemini의 토큰은 처음부터 API 키다
ALTER TABLE task.ai_logins
  ADD COLUMN method text NOT NULL DEFAULT 'subscription'
    CHECK (method IN ('subscription', 'api_key'));
UPDATE task.ai_logins SET method = 'api_key' WHERE tool = 'gemini';

-- 실행 하나의 사용량: 러너가 보고마다 지금까지의 합을 보낸다 (덮어써도 같다). 비용은 USD의 백만분의 일(micros)로.
-- cost_micros는 CLI가 알려 준 비용 (Claude Code의 total_cost_usd), 모르면 비워 두고 가격표로 계산한다
CREATE TABLE task.run_usage (
  run_id              uuid PRIMARY KEY REFERENCES task.task_runs(id),
  space_id            uuid NOT NULL,
  task_id             uuid NOT NULL REFERENCES task.tasks(id),
  agent_id            uuid REFERENCES task.agents(id),
  tool                text NOT NULL CHECK (char_length(tool) <= 40),
  model               text CHECK (char_length(model) <= 120),
  method              text NOT NULL CHECK (method IN ('subscription', 'api_key')),
  input_tokens        bigint NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens       bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_read_tokens   bigint NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_tokens  bigint NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  cost_micros         bigint CHECK (cost_micros >= 0),
  started_at          timestamptz NOT NULL,
  updated_at          timestamptz NOT NULL
);
CREATE INDEX run_usage_space_started ON task.run_usage (space_id, started_at);
CREATE INDEX run_usage_task ON task.run_usage (task_id);

-- 가격표: 엔진 · 모델마다 토큰 100만 개의 값 (USD micros). 처음에는 비어 있다 (관리자가 넣는다).
-- 모델 ''는 그 엔진의 기본값 (모델마다 값이 없을 때)
CREATE TABLE task.ai_prices (
  id                   uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id             uuid NOT NULL,
  tool                 text NOT NULL CHECK (char_length(tool) <= 40),
  model                text NOT NULL DEFAULT '' CHECK (char_length(model) <= 120),
  input_micros         bigint NOT NULL CHECK (input_micros >= 0),
  output_micros        bigint NOT NULL CHECK (output_micros >= 0),
  cache_read_micros    bigint NOT NULL CHECK (cache_read_micros >= 0),
  cache_write_micros   bigint NOT NULL CHECK (cache_write_micros >= 0),
  version              int NOT NULL DEFAULT 1,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, tool, model)
);

-- migrate:down
DROP TABLE task.ai_prices;
DROP TABLE task.run_usage;
ALTER TABLE task.ai_logins DROP COLUMN method;
