-- migrate:up
-- R4 (2026-12-16): email 플러그인과 내 컴퓨터 러너를 지운다 (원칙 2의 예외, 지우기 전에 백업 zip).
-- 메일: 플러그인의 스키마 email · 플러그인 줄 · 설정, 알림의 종류별 메일 칸, 스케줄의 "메일로 받기" 칸.
--   비밀번호를 잊으면 서버에서 pnpm run owner reset-password (메일 코드는 없다).
--   아직 처리하지 않은 platform.notice.sent 이벤트는 받을 곳이 없어 지운다.
-- 내 컴퓨터 러너: 권한이 run 하나뿐인 기기(콘솔의 러너 추가 · moida connect --runner)를 끊는다. 줄은 남긴다.
--   서버 러너(run · server) · 코드 러너 칸(run · sandbox)은 그대로다.

DROP SCHEMA IF EXISTS email CASCADE; -- 플러그인 마이그레이션이 없는 새 DB에는 없다
DELETE FROM platform.plugins WHERE name = 'email';
DELETE FROM platform.outbox WHERE topic = 'platform.notice.sent';

ALTER TABLE platform.notice_settings DROP COLUMN mail;
ALTER TABLE task.schedules DROP COLUMN mail;

UPDATE account.devices
SET revoked_at = now(), meta = meta || '{"revoked_by": "r4_pc_runner"}'::jsonb, version = version + 1
WHERE revoked_at IS NULL AND scopes = ARRAY['run']::text[];

-- migrate:down
-- 칸과 빈 스키마를 지운 때의 모양 그대로 되살린다 (CI가 모든 마이그레이션을 되돌려 보기 때문).
-- 끊은 기기 · 지운 이벤트 · 플러그인 줄 · 스키마 email(그 마이그레이션은 플러그인과 함께 지웠다)은 되살리지 않는다.

ALTER TABLE task.schedules ADD COLUMN mail boolean DEFAULT false NOT NULL;
ALTER TABLE task.schedules ADD CONSTRAINT schedules_mail_chat CHECK (((NOT mail) OR (destination = 'chat'::text)));
ALTER TABLE platform.notice_settings ADD COLUMN mail jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE platform.notice_settings ADD CONSTRAINT notice_settings_mail_check CHECK ((jsonb_typeof(mail) = 'object'::text));

