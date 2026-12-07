-- migrate:up

-- 바깥 요청의 조건 (docs/바깥연결.md 3장, 2026-12-07): 바깥 서비스가 요청에 완료 조건 · 하지 말 것 · 답의 JSON 모양을 싣는다.
-- 완료 조건 · 하지 말 것은 Moda 에이전트의 지시와 검토 루프(검토 에이전트 · Moda 판단)의 기준이 되고,
-- 모양(JSON Schema의 작은 부분)은 서버가 답을 검사해 어긋나면 검토 루프에서 고치게 한다
ALTER TABLE task.service_runs
  ADD COLUMN done_when text[] NOT NULL DEFAULT '{}' CHECK (cardinality(done_when) <= 10),
  ADD COLUMN must_not text[] NOT NULL DEFAULT '{}' CHECK (cardinality(must_not) <= 10),
  ADD COLUMN output_schema jsonb CHECK (output_schema IS NULL OR format = 'json');

-- migrate:down
ALTER TABLE task.service_runs DROP COLUMN output_schema, DROP COLUMN must_not, DROP COLUMN done_when;
