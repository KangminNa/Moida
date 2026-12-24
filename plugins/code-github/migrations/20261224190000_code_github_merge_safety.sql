-- migrate:up
-- 머지 안전 (2026-12-24, docs/허브.md 5w · 5y).
-- head_at: 지금 head가 올라온 때. 방금 올라온 커밋은 검사가 아직 다 뜨지 않았을 수 있어 2분을 기다린다.
-- 이미 있던 줄은 지금으로 채워 한 번만 더 기다린다
ALTER TABLE code_github.pulls ADD COLUMN head_at timestamptz NOT NULL DEFAULT now();
-- reason: 고친 커밋을 사람이 보고 올려야 하는 까닭 (needs_person 테스트 · CI 설정이 바뀜, unpushed 올리지 않은 커밋이 끼어 있음)
ALTER TABLE code_github.pull_repairs ADD COLUMN reason text CHECK (length(reason) <= 40);

-- migrate:down
ALTER TABLE code_github.pull_repairs DROP COLUMN reason;
ALTER TABLE code_github.pulls DROP COLUMN head_at;
