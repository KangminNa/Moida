-- migrate:up
-- AI PR 검토를 지운다 (2026-12-16, 새 방향: docs/기획서.md 결정). 머지 승인은 그대로 사람이 한다.
-- 검토 기록은 버린다 (원칙 2의 예외, 지우기 전에 백업 zip을 받는다).
DROP TRIGGER pull_reviews_keep ON code_github.pull_reviews;
DROP TABLE code_github.pull_reviews;
DROP FUNCTION code_github.pull_reviews_keep();
ALTER TABLE code_github.repos DROP COLUMN review_post;
ALTER TABLE code_github.pulls DROP COLUMN summary_comment_id;

-- migrate:down
-- 빈 표로 되살린다 (지운 기록은 돌아오지 않는다)
ALTER TABLE code_github.pulls ADD COLUMN summary_comment_id bigint;
ALTER TABLE code_github.repos ADD COLUMN review_post boolean NOT NULL DEFAULT false;
CREATE TABLE code_github.pull_reviews (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  pull_id uuid NOT NULL REFERENCES code_github.pulls(id),
  task_id uuid NOT NULL,
  approval_id uuid NOT NULL,
  head_sha text NOT NULL CHECK (head_sha ~ '^[0-9a-f]{40}$'),
  round integer NOT NULL CHECK (round BETWEEN 1 AND 100),
  state text NOT NULL DEFAULT 'open' CHECK (state = ANY (ARRAY['open', 'done', 'stale'])),
  verdict text CHECK (verdict = ANY (ARRAY['pass', 'fix'])),
  summary text CHECK (char_length(summary) <= 2000),
  findings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(findings) = 'array' AND jsonb_array_length(findings) <= 30),
  resolved text[] NOT NULL DEFAULT '{}' CHECK (cardinality(resolved) <= 30),
  next text CHECK (next = ANY (ARRAY['redo', 'approval'])),
  post_state text CHECK (post_state = ANY (ARRAY['due', 'posted', 'failed'])),
  post_error text CHECK (char_length(post_error) <= 500),
  github_review_id bigint,
  posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CONSTRAINT pull_reviews_head_once UNIQUE (pull_id, head_sha),
  CONSTRAINT pull_reviews_decided CHECK ((state = 'done') = (verdict IS NOT NULL AND next IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX pull_reviews_pull_idx ON code_github.pull_reviews (pull_id, id DESC);
CREATE INDEX pull_reviews_post_due ON code_github.pull_reviews (decided_at) WHERE post_state = 'due';
CREATE FUNCTION code_github.pull_reviews_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PR 검토는 지우지 않아요';
  END IF;
  IF OLD.verdict IS NOT NULL AND (
    NEW.verdict IS DISTINCT FROM OLD.verdict OR NEW.summary IS DISTINCT FROM OLD.summary
    OR NEW.findings IS DISTINCT FROM OLD.findings OR NEW.head_sha IS DISTINCT FROM OLD.head_sha
  ) THEN
    RAISE EXCEPTION '정한 PR 검토는 바꾸지 않아요';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pull_reviews_keep BEFORE UPDATE OR DELETE ON code_github.pull_reviews
  FOR EACH ROW EXECUTE FUNCTION code_github.pull_reviews_keep();
