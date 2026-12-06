-- migrate:up
-- AI PR 검토 (K3b-2, 2026-12-06, docs/코드작업.md 9장): 머지 승인이 올라오면 검토 일(code_review)을 열고,
-- 코드 검토 에이전트의 판정(pass · fix)과 찾은 것을 남긴다. head 하나에 검토 하나. 정한 판정은 바꾸지 않고 지우지 않는다 (원칙 2).
-- post_state: 관리자가 저장소에 켠 경우만 GitHub에 옮긴다 (due → posted · failed, 끈 저장소는 NULL). 옮기는 것은 서버이고 COMMENT로만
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

-- 정한 판정 · 찾은 것은 바꾸지 않고, 검토 줄은 지우지 않는다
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

-- 저장소마다 GitHub에 검토를 옮길지 (관리자가 켠다, 기본 꺼짐)
ALTER TABLE code_github.repos ADD COLUMN review_post boolean NOT NULL DEFAULT false;

-- 검토가 읽을 원래 일의 지시 · 일감 (PR을 남길 때 그 작업에서 옮겨 둔다), GitHub의 요약 댓글 하나(푸시마다 고친다)
ALTER TABLE code_github.pulls
  ADD COLUMN spec text NOT NULL DEFAULT '' CHECK (char_length(spec) <= 20000),
  ADD COLUMN work_item_id uuid,
  ADD COLUMN summary_comment_id bigint;

-- migrate:down
ALTER TABLE code_github.pulls DROP COLUMN summary_comment_id, DROP COLUMN work_item_id, DROP COLUMN spec;
ALTER TABLE code_github.repos DROP COLUMN review_post;
DROP TABLE code_github.pull_reviews;
DROP FUNCTION code_github.pull_reviews_keep();
