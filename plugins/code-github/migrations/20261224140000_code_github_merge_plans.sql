-- migrate:up
-- O6c 머지 예약 (2026-12-24, docs/허브.md 5y). 사람이 PR의 커밋을 보고 예약하면 CI 통과 · 의견 해결 뒤에 서버가 머지한다.
-- 예약은 지우지 않고 끝난 까닭을 남긴다
CREATE TABLE code_github.merge_plans (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  pull_id uuid NOT NULL REFERENCES code_github.pulls(id),
  -- 예약한 사람과 그때 본 커밋. account.users의 id를 값으로만 (모듈 사이 외래키 없음)
  planned_by uuid NOT NULL,
  planned_sha text NOT NULL CHECK (planned_sha ~ '^[0-9a-f]{40}$'),
  -- 머지해도 되는 커밋. Moda가 이어 고쳐 올린 만큼만 앞으로 간다
  head_sha text NOT NULL CHECK (head_sha ~ '^[0-9a-f]{40}$'),
  head_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'merging', 'merged', 'canceled')),
  -- 무엇을 기다리나. count는 해결되지 않은 의견 수
  wait_for text NOT NULL DEFAULT 'checking'
    CHECK (wait_for IN ('checking', 'ci', 'ci_failed', 'opinions', 'fixing')),
  wait_count integer NOT NULL DEFAULT 0 CHECK (wait_count >= 0),
  -- 취소된 까닭
  reason text CHECK (reason IN ('person', 'other_commit', 'held', 'stopped', 'conflict',
    'closed', 'refused', 'unreadable', 'expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT merge_plans_reason CHECK ((status = 'canceled') = (reason IS NOT NULL))
);
CREATE UNIQUE INDEX merge_plans_live ON code_github.merge_plans (pull_id)
  WHERE status IN ('waiting', 'merging');
CREATE INDEX merge_plans_pull ON code_github.merge_plans (pull_id, id DESC);

-- 예약으로 하는 머지에는 승인이 없다
ALTER TABLE code_github.pulls
  DROP CONSTRAINT pulls_merging,
  ADD CONSTRAINT pulls_merging CHECK (status <> 'merging' OR merge_asked_at IS NOT NULL);

-- migrate:down
DROP TABLE code_github.merge_plans;
UPDATE code_github.pulls SET status = 'open' WHERE status = 'merging' AND merge_approval_id IS NULL;
ALTER TABLE code_github.pulls
  DROP CONSTRAINT pulls_merging,
  ADD CONSTRAINT pulls_merging CHECK (
    status <> 'merging' OR (merge_approval_id IS NOT NULL AND merge_asked_at IS NOT NULL)
  );
