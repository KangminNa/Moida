-- migrate:up
-- 바깥 PR의 머지 승인 (2026-12-10, docs/코드작업.md 9i): Moda가 GitHub MCP(읽기 전용)로 읽은 PR 중
-- Moida의 코드 작업이 열지 않은 것(내 컴퓨터의 AI · 사람이 연 PR)도 머지 승인(code.pr.merge)의 대상이 되게 한다.
-- 그런 줄은 연 작업이 없고(task_id NULL) 브랜치 이름이 자유롭다. 제목은 승인 카드에 보인다
ALTER TABLE code_github.pulls
  ALTER COLUMN task_id DROP NOT NULL,
  ADD COLUMN title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 300),
  DROP CONSTRAINT pulls_branch_check,
  ADD CONSTRAINT pulls_branch_check CHECK (
    CASE WHEN task_id IS NULL
      THEN branch ~ '^[A-Za-z0-9._/-]{1,255}$' AND branch !~ '\.\.'
      ELSE branch ~ '^(moida|cairn)/[0-9a-f-]{36}$'
    END
  );

-- migrate:down
DELETE FROM code_github.pull_reviews
  WHERE pull_id IN (SELECT id FROM code_github.pulls WHERE task_id IS NULL);
DELETE FROM code_github.pulls WHERE task_id IS NULL;
ALTER TABLE code_github.pulls
  DROP CONSTRAINT pulls_branch_check,
  DROP COLUMN title,
  ALTER COLUMN task_id SET NOT NULL,
  ADD CONSTRAINT pulls_branch_check CHECK ((branch ~ '^(moida|cairn)/[0-9a-f-]{36}$'::text));
