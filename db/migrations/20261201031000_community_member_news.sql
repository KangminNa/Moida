-- migrate:up
-- 앱 소식 메일 받기 (2026-12-01, 기획서 결정 기록 "앱 소식 메일", 원칙 7 그대로: 보낼 때마다 승인):
-- 회원이 이 앱의 소식 메일을 받기로 한 때. null이면 받지 않는다 (기본 꺼짐). 가입 · 참여 · 내 정보에서 켜고 끄고,
-- 메일의 해지 링크로 끊으면 다시 null. 앱에서 나가면 함께 지운다. 주소는 메일 플러그인이 보낼 차례에만 묻는다 (Lookups member-news-address)
ALTER TABLE community.members ADD COLUMN news_mail_at timestamptz;

-- migrate:down
ALTER TABLE community.members DROP COLUMN news_mail_at;
