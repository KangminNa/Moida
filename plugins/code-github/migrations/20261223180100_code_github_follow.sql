-- migrate:up
-- O6a CI 실패 이어 고치기 (2026-12-23, docs/허브.md 5w). 변경 탭에서 연 PR의 CI가 떨어지면 그 PR을 연 세션에서 Moda가 고친다.
-- chat_id는 task.chats의 id를 값으로만 (모듈 사이 외래키 없음)
ALTER TABLE code_github.pulls
  ADD COLUMN chat_id uuid,
  -- 켠 때 (비면 꺼짐). 고친 횟수는 이때부터 센다
  ADD COLUMN followed_at timestamptz,
  -- 스스로 멈춘 까닭. 다시 켜면 비운다
  ADD COLUMN follow_stop text CHECK (char_length(follow_stop) <= 40),
  -- 통과를 알린 커밋
  ADD COLUMN follow_passed text,
  ADD CONSTRAINT pulls_follow_chat CHECK (followed_at IS NULL OR chat_id IS NOT NULL);

CREATE TABLE code_github.pull_repairs (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  pull_id uuid NOT NULL REFERENCES code_github.pulls(id),
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 10),
  -- CI가 떨어진 커밋과 떨어진 검사 [{name, output}]
  head_sha text NOT NULL CHECK (head_sha ~ '^[0-9a-f]{40}$'),
  checks jsonb NOT NULL,
  -- 고친 뒤에도 같은 실패인지 견주는 값. 출력을 읽지 못했으면 비운다
  fingerprint text NOT NULL DEFAULT '' CHECK (char_length(fingerprint) <= 64),
  -- asked 세션이 다른 일을 하는 중 · fixing · pushing 앱이 올리는 중 · held 사람이 보고 올려야 함 · pushed · stopped
  status text NOT NULL DEFAULT 'asked'
    CHECK (status IN ('asked', 'fixing', 'pushing', 'held', 'pushed', 'stopped')),
  pushed_sha text CHECK (pushed_sha ~ '^[0-9a-f]{40}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pull_repairs_open ON code_github.pull_repairs (pull_id)
  WHERE status IN ('asked', 'fixing', 'pushing', 'held');
CREATE INDEX pull_repairs_pull ON code_github.pull_repairs (pull_id, id DESC);

-- migrate:down
DROP TABLE code_github.pull_repairs;
ALTER TABLE code_github.pulls
  DROP CONSTRAINT pulls_follow_chat,
  DROP COLUMN follow_passed,
  DROP COLUMN follow_stop,
  DROP COLUMN followed_at,
  DROP COLUMN chat_id;
