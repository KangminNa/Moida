-- migrate:up
-- 메일 알림 › 사람 탭 (2026-12-01, 기획서 결정 기록 "메일 알림 사람 탭", docs/이메일.md, 원칙 7 · 8 그대로).
--   주소 바꾸기: 관리자가 구독자의 주소를 바꾸면 새 주소(move_to)로 확인 메일을 보낸다(move_token, 일꾼이 보낸 때 move_sent_at).
--     새 주소에서 확인 링크를 누르기 전까지는 지금 주소(address)로 계속 받고, 누르면 그 사람의 줄들이 새 주소로 바뀐다.
--     7일 안에 누르지 않으면 바꾸기 요청만 지운다 (지금 주소는 그대로)
ALTER TABLE email.subscribers
  ADD COLUMN move_to text,
  ADD COLUMN move_token text,
  ADD COLUMN move_sent_at timestamptz,
  ADD CONSTRAINT subscribers_move_pair CHECK ((move_to IS NULL) = (move_token IS NULL));
-- 확인 링크로 찾는다
CREATE INDEX subscribers_move_token_idx ON email.subscribers (move_token) WHERE move_token IS NOT NULL;

-- migrate:down
DROP INDEX email.subscribers_move_token_idx;
ALTER TABLE email.subscribers
  DROP CONSTRAINT subscribers_move_pair,
  DROP COLUMN move_sent_at,
  DROP COLUMN move_token,
  DROP COLUMN move_to;
