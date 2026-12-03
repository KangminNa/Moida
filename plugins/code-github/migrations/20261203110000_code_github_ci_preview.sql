-- migrate:up
-- 승인 카드의 CI · 미리 보기 (Moida 2 S2 코드 공장, docs/운영.md 8.2): 반복 작업이 열린 PR의 head 커밋 상태를 읽어 남긴다.
-- ci: 통과 · 도는 중 · 떨어짐 · CI 없음 (아직 못 봤으면 NULL), preview_url: CI가 커밋 상태(context에 preview)로 남긴 주소
ALTER TABLE code_github.pulls
  ADD COLUMN ci text,
  ADD COLUMN preview_url text,
  ADD COLUMN ci_checked_at timestamptz,
  ADD CONSTRAINT pulls_ci_check CHECK (ci = ANY (ARRAY['success'::text, 'pending'::text, 'failure'::text, 'none'::text])),
  ADD CONSTRAINT pulls_preview_url_check CHECK (preview_url ~ '^https?://' AND char_length(preview_url) <= 500);

CREATE INDEX pulls_ci_due ON code_github.pulls (ci_checked_at NULLS FIRST) WHERE status = 'open';

-- migrate:down
DROP INDEX code_github.pulls_ci_due;
ALTER TABLE code_github.pulls
  DROP CONSTRAINT pulls_preview_url_check,
  DROP CONSTRAINT pulls_ci_check,
  DROP COLUMN ci_checked_at,
  DROP COLUMN preview_url,
  DROP COLUMN ci;
