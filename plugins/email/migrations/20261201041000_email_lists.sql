-- migrate:up
-- 받는 사람 목록 (2026-12-01, 기획서 결정 기록 "대화에서 정한 사람들에게 메일", docs/이메일.md, 원칙 7 · 8 그대로).
--   관리자가 콘솔(일 › 메일 구독)에서 목록(예: 운영팀)을 만들고 사람마다 이름 · 주소를 넣는다. 넣으면 그 사람에게 확인 메일이 가고
--   확인한 사람만 받는다(subscribers의 list_id 줄, 확인 · 해지는 방문자 구독과 같은 길). 메일마다 해지 링크.
--   AI는 목록 이름과 확인된 사람 수만 보고(mail_lists) 초안(mail_list_draft, sends.kind list)을 남겨 결재 email.app.send를 올린다.
--   주소는 콘솔의 관리자만 넣고 본다. 목록마다 하루 한도(기본 1통)
CREATE TABLE email.lists (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  daily_max integer NOT NULL DEFAULT 1 CHECK (daily_max BETWEEN 1 AND 3),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, name)
);

ALTER TABLE email.subscribers
  ADD COLUMN list_id uuid REFERENCES email.lists (id) ON DELETE CASCADE,
  ADD COLUMN person_name text CHECK (char_length(person_name) BETWEEN 1 AND 40),
  DROP CONSTRAINT subscribers_kind_fields,
  ADD CONSTRAINT subscribers_kind_fields CHECK (
    (list_id IS NULL AND account_id IS NULL AND member_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL)
    OR (list_id IS NULL AND account_id IS NOT NULL AND member_id IS NULL AND app_id IS NULL AND space_id IS NOT NULL AND status = 'active')
    OR (list_id IS NULL AND member_id IS NOT NULL AND account_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL
        AND space_id IS NOT NULL AND status = 'active')
    OR (list_id IS NOT NULL AND account_id IS NULL AND member_id IS NULL AND app_id IS NULL AND app_name IS NOT NULL
        AND space_id IS NOT NULL AND person_name IS NOT NULL));
-- 목록 하나에 주소 하나
CREATE UNIQUE INDEX subscribers_list_address_idx ON email.subscribers (list_id, address) WHERE list_id IS NOT NULL;

ALTER TABLE email.sends
  ADD COLUMN list_id uuid REFERENCES email.lists (id) ON DELETE SET NULL,
  DROP CONSTRAINT sends_kind_check,
  ADD CONSTRAINT sends_kind_check CHECK (kind IN ('post', 'news', 'app', 'list')),
  DROP CONSTRAINT sends_kind_fields,
  ADD CONSTRAINT sends_kind_fields CHECK (
    (kind = 'post' AND post_id IS NOT NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND link IS NOT NULL)
    OR (kind = 'news' AND post_id IS NULL AND body IS NOT NULL AND request_id IS NOT NULL)
    OR (kind = 'app' AND post_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL)
    OR (kind = 'list' AND post_id IS NULL AND app_id IS NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL));
-- 목록마다 하루 한도를 센다
CREATE INDEX sends_list_idx ON email.sends (list_id, created_at) WHERE kind = 'list';

ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app', 'list'));

-- migrate:down
DELETE FROM email.usage WHERE kind = 'list';
ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app'));
DROP INDEX email.sends_list_idx;
DELETE FROM email.sends WHERE kind = 'list';
ALTER TABLE email.sends
  DROP CONSTRAINT sends_kind_fields,
  ADD CONSTRAINT sends_kind_fields CHECK (
    (kind = 'post' AND post_id IS NOT NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND link IS NOT NULL)
    OR (kind = 'news' AND post_id IS NULL AND body IS NOT NULL AND request_id IS NOT NULL)
    OR (kind = 'app' AND post_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL AND body IS NOT NULL
        AND request_id IS NOT NULL AND source IS NOT NULL)),
  DROP CONSTRAINT sends_kind_check,
  ADD CONSTRAINT sends_kind_check CHECK (kind IN ('post', 'news', 'app')),
  DROP COLUMN list_id;
DELETE FROM email.deliveries d USING email.subscribers p
  WHERE d.subscriber_id = p.id AND p.list_id IS NOT NULL;
DELETE FROM email.subscribers WHERE list_id IS NOT NULL;
DROP INDEX email.subscribers_list_address_idx;
ALTER TABLE email.subscribers
  DROP CONSTRAINT subscribers_kind_fields,
  ADD CONSTRAINT subscribers_kind_fields CHECK (
    (account_id IS NULL AND member_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL)
    OR (account_id IS NOT NULL AND member_id IS NULL AND app_id IS NULL AND space_id IS NOT NULL AND status = 'active')
    OR (member_id IS NOT NULL AND account_id IS NULL AND app_id IS NOT NULL AND app_name IS NOT NULL
        AND space_id IS NOT NULL AND status = 'active')),
  DROP COLUMN person_name,
  DROP COLUMN list_id;
DROP TABLE email.lists;
