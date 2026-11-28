-- migrate:up
-- 러너가 지금 돌릴 수 있는 엔진 (2026-11-28 대표가 엔진을 고른다): 일을 빌릴 때(next_jobs) 설치된 CLI와 쓸 수 있는 로그인을 합친
-- 엔진(LeasePolicy.workTools)을 적는다. 대표가 하위 작업의 engine을 고를 때 · 검토를 다른 엔진으로 돌릴 때 최근에 닿은 러너들의 것만 고른다.
-- 옛 러너(도구를 알리지 않음)는 빈 목록 그대로
ALTER TABLE task.runners ADD COLUMN engines text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(engines) <= 10);

-- migrate:down
ALTER TABLE task.runners DROP COLUMN engines;
