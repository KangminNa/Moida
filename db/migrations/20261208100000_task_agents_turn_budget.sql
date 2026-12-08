-- migrate:up

-- 요청 하나의 예산 (2026-12-08 설계 먼저 · 3회차 비교): 대화의 요청 하나(첫 회차와 검토 루프가 연 고치는 회차들,
-- 그 아래 하위 작업 전부)가 쓸 수 있는 시간(분, 사람 승인을 기다린 시간은 빼고) · 토큰 · 실행 수.
-- 넘으면 서버가 그 요청의 일을 멈추고 지금까지 가장 나은 회차로 카드를 만든다 (TurnBudgetJob). Moda가 승인 없이 바꾸고 알린다
ALTER TABLE task.agents
  ADD COLUMN turn_minutes smallint DEFAULT 120 NOT NULL,
  ADD COLUMN turn_tokens integer DEFAULT 1000000 NOT NULL,
  ADD COLUMN turn_runs smallint DEFAULT 40 NOT NULL,
  ADD CONSTRAINT agents_turn_minutes_check CHECK (turn_minutes BETWEEN 10 AND 720),
  ADD CONSTRAINT agents_turn_tokens_check CHECK (turn_tokens BETWEEN 100000 AND 10000000),
  ADD CONSTRAINT agents_turn_runs_check CHECK (turn_runs BETWEEN 5 AND 200);

-- migrate:down

ALTER TABLE task.agents
  DROP COLUMN turn_minutes,
  DROP COLUMN turn_tokens,
  DROP COLUMN turn_runs;
