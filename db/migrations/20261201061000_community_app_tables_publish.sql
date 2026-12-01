-- migrate:up
-- 공개하는 앱 표 (2026-12-01, 블로그도 앱 중 하나): 선언의 "publish": true면 Moida가 줄마다 status(draft · published)를 붙이고,
-- 방문자 · 회원은 공개한 줄만 본다. 쓰기는 임시까지이고 공개는 관리자의 [공개]나 승인(app.row.publish)으로만 (원칙 7).
-- 실제 표의 status 칸과 정책은 AppTableRepository.ensure가 맞춘다 (앱마다의 스키마라 여기서 만들지 않는다).
ALTER TABLE community.app_tables ADD COLUMN publish boolean NOT NULL DEFAULT false;

-- migrate:down
ALTER TABLE community.app_tables DROP COLUMN publish;
