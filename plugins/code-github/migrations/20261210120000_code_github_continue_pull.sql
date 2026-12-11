-- migrate:up
-- 이미 연 PR을 이어서 고치기 (2026-12-10, docs/코드작업.md 9j): 코드 작업 요청이 Moida가 연 열린 PR 하나를 가리키면
-- 열린 코드 작업은 새 브랜치 · 새 PR이 아니라 그 PR의 브랜치에 앞 변경을 다시 얹고 같은 PR을 고친다
ALTER TABLE code_github.task_asks
  ADD COLUMN continue_pull_id uuid;

-- migrate:down
ALTER TABLE code_github.task_asks
  DROP COLUMN continue_pull_id;
