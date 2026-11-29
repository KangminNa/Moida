-- migrate:up
-- 결과 화면 (2026-11-29): 러너가 찍은 화면 그림. 결과 카드 · 작업 상세에만 싣고,
-- 페이지 판 · 앱 코드 버전으로 내보내는 결과물 묶음(task.page.built · task.app_code.built)에는 넣지 않는다
ALTER TABLE task.outputs ADD COLUMN shot boolean NOT NULL DEFAULT false;

-- migrate:down
ALTER TABLE task.outputs DROP COLUMN shot;
