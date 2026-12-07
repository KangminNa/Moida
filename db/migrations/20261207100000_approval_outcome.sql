-- migrate:up
-- 승인 뒤 실행 결과 (2026-12-07, 코드작업.md 9f): 승인한 동작을 대상 모듈이 실행한 결과를 승인에 남긴다.
-- 비어 있으면 아직 실행 중(승인했으면), done이면 끝, failed면 outcome_error에 까닭. 승인 화면 · 대화 카드가 읽는다
ALTER TABLE task.approvals
  ADD COLUMN outcome text,
  ADD COLUMN outcome_error text,
  ADD COLUMN outcome_at timestamptz,
  ADD CONSTRAINT approvals_outcome_check CHECK (outcome IN ('done', 'failed')),
  ADD CONSTRAINT approvals_outcome_at_check CHECK ((outcome IS NULL) = (outcome_at IS NULL));

-- 이미 승인한 것은 결과를 모른다: 끝난 것으로 둔다 (화면에 "실행 중"이 남지 않게)
UPDATE task.approvals
SET outcome = 'done', outcome_at = coalesce(decided_at, created_at)
WHERE status = 'approved';

-- migrate:down
ALTER TABLE task.approvals
  DROP CONSTRAINT approvals_outcome_at_check,
  DROP CONSTRAINT approvals_outcome_check,
  DROP COLUMN outcome_at,
  DROP COLUMN outcome_error,
  DROP COLUMN outcome;
