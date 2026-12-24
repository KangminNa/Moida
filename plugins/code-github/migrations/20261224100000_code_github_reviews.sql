-- migrate:up
-- O6b 리뷰 의견 이어 고치기 (2026-12-24, docs/허브.md 5x). 리뷰 의견이 달리면 그 PR을 연 세션에서 Moda가 고치고,
-- 의견마다 결과와 답글 초안을 남긴다. 답글은 사람이 눌러야 GitHub에 올라간다
ALTER TABLE code_github.pulls
  -- 켠 때 (비면 꺼짐) · 스스로 멈춘 까닭 · 마지막으로 의견을 읽은 때
  ADD COLUMN review_followed_at timestamptz,
  ADD COLUMN review_stop text CHECK (char_length(review_stop) <= 40),
  ADD COLUMN review_read_at timestamptz,
  ADD CONSTRAINT pulls_review_chat CHECK (review_followed_at IS NULL OR chat_id IS NOT NULL);

ALTER TABLE code_github.pull_repairs
  ADD COLUMN kind text NOT NULL DEFAULT 'ci' CHECK (kind IN ('ci', 'review')),
  -- 고치는 회차의 일. task.tasks의 id를 값으로만 (모듈 사이 외래키 없음)
  ADD COLUMN task_id uuid,
  DROP CONSTRAINT pull_repairs_status_check,
  -- answered 고칠 것 없이 답만 남김
  ADD CONSTRAINT pull_repairs_status_check
    CHECK (status IN ('asked', 'fixing', 'pushing', 'held', 'pushed', 'answered', 'stopped'));
CREATE INDEX pull_repairs_task ON code_github.pull_repairs (task_id) WHERE task_id IS NOT NULL;

CREATE TABLE code_github.review_items (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  pull_id uuid NOT NULL REFERENCES code_github.pulls(id),
  -- GitHub의 스레드 · 리뷰 · 댓글 id
  thread_id text NOT NULL CHECK (char_length(thread_id) <= 200),
  -- line 줄 의견 · review 리뷰의 본문 · talk PR의 일반 대화
  kind text NOT NULL CHECK (kind IN ('line', 'review', 'talk')),
  path text NOT NULL DEFAULT '',
  line integer,
  url text NOT NULL DEFAULT '',
  -- 오간 말 [{id, author, body}]. 처음 말과 마지막 말들
  comments jsonb NOT NULL,
  -- 마지막으로 본 말. 그 뒤에 달린 것이 새 말이다
  last_id text NOT NULL,
  said_at timestamptz NOT NULL,
  -- listed 사람이 고르면 맡김 · waiting 맡길 차례 · asked 고치는 중 · answered · resolved GitHub에서 해결됨
  status text NOT NULL CHECK (status IN ('listed', 'waiting', 'asked', 'answered', 'resolved')),
  -- 이때까지 조용하면 맡긴다
  quiet_until timestamptz,
  repair_id uuid REFERENCES code_github.pull_repairs(id),
  result text CHECK (result IN ('fixed', 'declined', 'question')),
  reply text NOT NULL DEFAULT '' CHECK (char_length(reply) <= 10000),
  -- asked 사람이 눌렀고 아직 올리지 않음 · sent · failed
  reply_status text CHECK (reply_status IN ('asked', 'sent', 'failed')),
  reply_asked_at timestamptz,
  reply_error text CHECK (char_length(reply_error) <= 300),
  -- 올린 답글의 GitHub id. 새 말로 세지 않는다
  posted_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pull_id, thread_id)
);
CREATE INDEX review_items_waiting ON code_github.review_items (pull_id) WHERE status = 'waiting';
CREATE INDEX review_items_reply ON code_github.review_items (pull_id) WHERE reply_status = 'asked';

-- migrate:down
DROP TABLE code_github.review_items;
DELETE FROM code_github.pull_repairs WHERE kind = 'review';
DROP INDEX code_github.pull_repairs_task;
ALTER TABLE code_github.pull_repairs
  DROP CONSTRAINT pull_repairs_status_check,
  ADD CONSTRAINT pull_repairs_status_check
    CHECK (status IN ('asked', 'fixing', 'pushing', 'held', 'pushed', 'stopped')),
  DROP COLUMN task_id,
  DROP COLUMN kind;
ALTER TABLE code_github.pulls
  DROP CONSTRAINT pulls_review_chat,
  DROP COLUMN review_read_at,
  DROP COLUMN review_stop,
  DROP COLUMN review_followed_at;
