-- migrate:up
-- 코드 작업과 데스크톱 작업 (2026-12-29, docs/허브.md 5d-2장). 앱에서 연 대화의 종류. 하는 일은 같고 앱이 나눠 보이는 데 쓴다.
-- 화면은 컴퓨터마다 하나라 데스크톱 작업은 두 개까지만 함께 빌려준다. 웹 · 쓰던 도구에서 열었으면 null
ALTER TABLE task.chats ADD COLUMN kind text;
ALTER TABLE task.chats ADD CONSTRAINT chats_kind CHECK (kind IN ('code', 'desktop'));

-- migrate:down
ALTER TABLE task.chats DROP CONSTRAINT chats_kind;
ALTER TABLE task.chats DROP COLUMN kind;
