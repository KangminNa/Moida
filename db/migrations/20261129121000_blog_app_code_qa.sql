-- migrate:up
-- 앱 QA (2026-11-29, docs/스토어.md 16장): AI 작업이 만든 버전에 러너가 본 QA 결과 (기능 목록 · 데이터 길 · 결과 · 바뀐 파일).
-- 버전과 함께 한 번 넣고 고치지 않는다 (추가만 하는 표). zip 올림 · 시작 코드 · 복원 버전은 null
ALTER TABLE blog.app_code_versions ADD COLUMN qa jsonb;

-- migrate:down
ALTER TABLE blog.app_code_versions DROP COLUMN qa;
