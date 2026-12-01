-- migrate:up
-- 앱 소식 메일 (2026-12-01, 기획서 결정 기록, docs/이메일.md, 원칙 7 그대로: 보낼 때마다 사람이 정한다).
--   받는 사람: 그 앱의 확인된 구독자(방문자) + 그 앱 소식 받기를 켠 회원(member_id, 코어의 community.member.news로 맞춘다).
--     같은 주소는 보낼 때 한 번만. 주소는 앱 함수 · AI · 앱 코드로 나가지 않는다 (수만 보인다)
--   보내기: 앱 함수의 broadcast는 보낼 준비(ready, 관리자가 콘솔에서 보내기), 일꾼의 mail_app_draft는 초안(draft) →
--     결재 email.app.send 승인. 연결한 글이 모두 공개될 때까지 기다리고(waiting) 24시간이 지나면 취소.
--   앱마다 하루 한도 · 보내지 않는 시간대 · 보내는 이름 · 새 글 소식 따로 보내기는 app_mail에 (줄이 없으면 기본값)
ALTER TABLE email.subscribers
  ADD COLUMN member_id uuid,
  DROP CONSTRAINT subscribers_account_or_app,
  ADD CONSTRAINT subscribers_kind_fields CHECK (
    (account_id IS NULL AND member_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL)
    OR (account_id IS NOT NULL AND member_id IS NULL AND app_id IS NULL AND space_id IS NOT NULL AND status = 'active')
    OR (member_id IS NOT NULL AND account_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL
        AND space_id IS NOT NULL AND status = 'active'));
-- 방문자 구독은 앱 · 주소마다 하나 (회원 줄은 같은 주소여도 따로 있고, 보낼 때 주소로 하나만 고른다)
ALTER TABLE email.subscribers DROP CONSTRAINT subscribers_app_id_address_key;
CREATE UNIQUE INDEX subscribers_app_address_idx ON email.subscribers (app_id, address) WHERE member_id IS NULL;
CREATE UNIQUE INDEX subscribers_member_idx ON email.subscribers (member_id) WHERE member_id IS NOT NULL;

ALTER TABLE email.sends
  ADD COLUMN posts uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN send_after timestamptz,
  ADD COLUMN source text CHECK (source IN ('function', 'agent')),
  DROP CONSTRAINT sends_kind_check,
  ADD CONSTRAINT sends_kind_check CHECK (kind IN ('post', 'news', 'app')),
  DROP CONSTRAINT sends_status_check,
  ADD CONSTRAINT sends_status_check
    CHECK (status IN ('draft', 'ready', 'waiting', 'sending', 'done', 'cancelled')),
  DROP CONSTRAINT sends_kind_fields,
  ADD CONSTRAINT sends_kind_fields CHECK (
    (kind = 'post' AND post_id IS NOT NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND link IS NOT NULL)
    OR (kind = 'news' AND post_id IS NULL AND body IS NOT NULL AND request_id IS NOT NULL)
    OR (kind = 'app' AND post_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL));
-- 앱마다 하루 한도를 센다
CREATE INDEX sends_app_idx ON email.sends (app_id, created_at) WHERE kind = 'app';

CREATE TABLE email.app_mail (
  app_id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  daily_max integer NOT NULL DEFAULT 1 CHECK (daily_max BETWEEN 1 AND 3),
  quiet_from smallint CHECK (quiet_from BETWEEN 0 AND 23),
  quiet_to smallint CHECK (quiet_to BETWEEN 0 AND 23),
  time_zone text NOT NULL DEFAULT 'Asia/Seoul' CHECK (char_length(time_zone) BETWEEN 1 AND 60),
  sender_name text CHECK (char_length(sender_name) BETWEEN 1 AND 50),
  post_notices boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((quiet_from IS NULL) = (quiet_to IS NULL))
);

ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app'));

-- migrate:down
DELETE FROM email.usage WHERE kind = 'app';
ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify'));
DROP TABLE email.app_mail;
DROP INDEX email.sends_app_idx;
DELETE FROM email.sends WHERE kind = 'app';
UPDATE email.sends SET status = 'cancelled' WHERE status = 'waiting';
ALTER TABLE email.sends
  DROP CONSTRAINT sends_kind_fields,
  ADD CONSTRAINT sends_kind_fields CHECK (
    (kind = 'post' AND post_id IS NOT NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND link IS NOT NULL)
    OR (kind = 'news' AND post_id IS NULL AND body IS NOT NULL AND request_id IS NOT NULL)),
  DROP CONSTRAINT sends_status_check,
  ADD CONSTRAINT sends_status_check CHECK (status IN ('draft', 'ready', 'sending', 'done', 'cancelled')),
  DROP CONSTRAINT sends_kind_check,
  ADD CONSTRAINT sends_kind_check CHECK (kind IN ('post', 'news')),
  DROP COLUMN source,
  DROP COLUMN send_after,
  DROP COLUMN posts;
DELETE FROM email.deliveries d USING email.subscribers p
  WHERE d.subscriber_id = p.id AND p.member_id IS NOT NULL;
DELETE FROM email.subscribers WHERE member_id IS NOT NULL;
DROP INDEX email.subscribers_member_idx;
DROP INDEX email.subscribers_app_address_idx;
ALTER TABLE email.subscribers ADD CONSTRAINT subscribers_app_id_address_key UNIQUE (app_id, address);
ALTER TABLE email.subscribers
  DROP CONSTRAINT subscribers_kind_fields,
  ADD CONSTRAINT subscribers_account_or_app CHECK (
    (account_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL)
    OR (account_id IS NOT NULL AND app_id IS NULL AND space_id IS NOT NULL AND status = 'active')),
  DROP COLUMN member_id;
