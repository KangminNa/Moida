-- migrate:up
-- 앱 관리 › 구독자 탭 (2026-12-01, 기획서 결정 기록 "앱 구독자 탭", docs/이메일.md, 원칙 7 · 8 그대로).
--   받는 것(사람마다): 새 글 소식(gets_posts) · 앱 소식(gets_news). 회원 알림은 notify_members 그대로.
--     기존 줄은 지금 받는 것을 그대로 켠 상태로 (둘 다 true). 둘 다 끄면 줄은 남고 아무것도 받지 않는다 (화면의 "해지")
--   관리자: 끄기는 바로, 켜기는 asked에 적고 그 사람에게 확인 메일(받는 것 바꾸기 링크)을 보낸다. 그 사람이 눌러야 켜진다
--     (ask_sent_at: 확인 메일을 보낸 때, 비어 있으면 일꾼이 보낸다)
--   직접 보내기(sends.kind direct): 관리자가 구독자 탭에서 고른 사람 · 거른 사람에게 바로 보내는 메일. 앱마다 하루 한도는 서버 상수
ALTER TABLE email.subscribers
  ADD COLUMN gets_posts boolean NOT NULL DEFAULT true,
  ADD COLUMN gets_news boolean NOT NULL DEFAULT true,
  ADD COLUMN asked text[] NOT NULL DEFAULT '{}' CHECK (asked <@ ARRAY['posts', 'news']::text[]),
  ADD COLUMN ask_sent_at timestamptz;
-- 확인 메일을 기다리는 켜기 요청을 일꾼이 찾는다
CREATE INDEX subscribers_asked_idx ON email.subscribers (created_at)
  WHERE asked <> '{}' AND ask_sent_at IS NULL;

ALTER TABLE email.sends
  DROP CONSTRAINT sends_kind_check,
  ADD CONSTRAINT sends_kind_check CHECK (kind IN ('post', 'news', 'app', 'list', 'direct')),
  DROP CONSTRAINT sends_kind_fields,
  ADD CONSTRAINT sends_kind_fields CHECK (
    (kind = 'post' AND post_id IS NOT NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND link IS NOT NULL)
    OR (kind = 'news' AND post_id IS NULL AND body IS NOT NULL AND request_id IS NOT NULL)
    OR (kind = 'app' AND post_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL)
    OR (kind = 'list' AND post_id IS NULL AND app_id IS NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL)
    OR (kind = 'direct' AND post_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NULL));
-- 앱마다 직접 보내기 하루 한도를 센다
CREATE INDEX sends_direct_idx ON email.sends (app_id, created_at) WHERE kind = 'direct';

ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app', 'list', 'direct'));

-- migrate:down
DELETE FROM email.usage WHERE kind = 'direct';
ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app', 'list'));
DROP INDEX email.sends_direct_idx;
DELETE FROM email.sends WHERE kind = 'direct';
ALTER TABLE email.sends
  DROP CONSTRAINT sends_kind_fields,
  ADD CONSTRAINT sends_kind_fields CHECK (
    (kind = 'post' AND post_id IS NOT NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND link IS NOT NULL)
    OR (kind = 'news' AND post_id IS NULL AND body IS NOT NULL AND request_id IS NOT NULL)
    OR (kind = 'app' AND post_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL)
    OR (kind = 'list' AND post_id IS NULL AND app_id IS NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL)),
  DROP CONSTRAINT sends_kind_check,
  ADD CONSTRAINT sends_kind_check CHECK (kind IN ('post', 'news', 'app', 'list'));
DROP INDEX email.subscribers_asked_idx;
ALTER TABLE email.subscribers
  DROP COLUMN ask_sent_at,
  DROP COLUMN asked,
  DROP COLUMN gets_news,
  DROP COLUMN gets_posts;
