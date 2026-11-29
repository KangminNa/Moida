-- migrate:up
-- 회원 알림 메일 (2026-11-29, 사용자 "추천대로" B안, 원칙 7의 예외): 회원이 이 앱의 알림 메일을 받기로 한 때.
-- null이면 받지 않는다 (기본 꺼짐). 앱 관리에서 관리자가 켠 앱만, 이 칸이 있는 회원에게만, 하루 한도 안에서 메일 플러그인이 보낸다.
-- 내 정보에서 끄거나 메일의 해지 링크로 끊으면 다시 null. 앱에서 나가면 함께 지운다
ALTER TABLE community.members ADD COLUMN notify_mail_at timestamptz;

-- migrate:down
ALTER TABLE community.members DROP COLUMN notify_mail_at;
