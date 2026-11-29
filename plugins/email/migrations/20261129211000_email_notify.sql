-- migrate:up
-- 회원 알림 메일 (2026-11-29, 원칙 7의 예외, docs/이메일.md): 앱의 서버 코드(앱 함수)가 그 앱의 회원 한 사람에게 보내는 알림.
--   notify_apps: 관리자가 앱 관리 › 모듈에서 켠 앱 (켜는 것이 그 앱의 미리 승인). 앱 코드 · moida.json이 아니라 여기에만 있다
--   notify_members: 알림 메일을 받기로 한 회원 (코어의 community.member.notify로 맞춘다). 주소는 두지 않고 보낼 때 묻는다
--   notify_notes: 함수가 남긴 알림 한 건. 회원마다 첫 건부터 10분 안의 것을 한 통으로 묶어 보낸다
ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify'));

CREATE TABLE email.notify_apps (
  app_id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  enabled_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email.notify_members (
  member_id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  app_id uuid NOT NULL,
  token text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notify_members_app_idx ON email.notify_members (app_id);

CREATE TABLE email.notify_notes (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  app_id uuid NOT NULL,
  member_id uuid NOT NULL,
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 80),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  error text CHECK (char_length(error) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
CREATE INDEX notify_notes_member_idx ON email.notify_notes (member_id, created_at);
CREATE INDEX notify_notes_status_idx ON email.notify_notes (status, created_at);

-- migrate:down
DROP TABLE email.notify_notes;
DROP TABLE email.notify_members;
DROP TABLE email.notify_apps;
DELETE FROM email.usage WHERE kind = 'notify';
ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check
  CHECK (kind IN ('code', 'notice', 'answer', 'test', 'confirm', 'post', 'news'));
