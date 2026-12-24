-- migrate:up
-- 예약을 취소한 까닭 하나를 더한다 (2026-12-24, docs/허브.md 5y): 합칠 브랜치가 저장소의 기준 브랜치가 아니다
ALTER TABLE code_github.merge_plans
  DROP CONSTRAINT merge_plans_reason_check,
  ADD CONSTRAINT merge_plans_reason_check CHECK (reason IN ('person', 'other_commit', 'held', 'stopped',
    'conflict', 'closed', 'refused', 'unreadable', 'expired', 'other_base'));

-- migrate:down
UPDATE code_github.merge_plans SET reason = 'other_commit' WHERE reason = 'other_base';
ALTER TABLE code_github.merge_plans
  DROP CONSTRAINT merge_plans_reason_check,
  ADD CONSTRAINT merge_plans_reason_check CHECK (reason IN ('person', 'other_commit', 'held', 'stopped',
    'conflict', 'closed', 'refused', 'unreadable', 'expired'));
