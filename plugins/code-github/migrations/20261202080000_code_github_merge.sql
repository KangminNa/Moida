-- migrate:up
-- 승인 = 머지 (Moida 2 S2 코드 공장, docs/운영.md 8.2): code.pr.merge가 승인되면 PR을 merging으로 두고, 패키지의 반복 작업이
-- 트랜잭션 밖에서 CI 상태를 보고 저장소 서비스(GitHub · Forgejo)에 머지한다. 기다리는 동안 승인 id · 처음 요청한 때를 둔다
ALTER TABLE code_github.pulls DROP CONSTRAINT pulls_status_check;
ALTER TABLE code_github.pulls ADD CONSTRAINT pulls_status_check
  CHECK (status IN ('open', 'merging', 'merged', 'closed'));
ALTER TABLE code_github.pulls
  ADD COLUMN merge_approval_id uuid,
  ADD COLUMN merge_asked_at timestamptz,
  ADD COLUMN merge_error text CHECK (char_length(merge_error) <= 500),
  ADD CONSTRAINT pulls_merging CHECK (status <> 'merging' OR (merge_approval_id IS NOT NULL AND merge_asked_at IS NOT NULL));

-- migrate:down
ALTER TABLE code_github.pulls DROP CONSTRAINT pulls_merging,
  DROP COLUMN merge_error, DROP COLUMN merge_asked_at, DROP COLUMN merge_approval_id;
ALTER TABLE code_github.pulls DROP CONSTRAINT pulls_status_check;
ALTER TABLE code_github.pulls ADD CONSTRAINT pulls_status_check CHECK (status IN ('open', 'merged', 'closed'));
