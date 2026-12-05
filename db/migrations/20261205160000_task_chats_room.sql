-- migrate:up

-- 작업장 W1b-3 (docs/작업장.md 12.7): 대화가 가리키는 작업장의 작업 (workshop.rooms의 id, 모듈 사이 외래키 없음).
-- 열 때만 정한다. 그 대화의 회차 · 하위 작업이 이 작업을 물려받아 에이전트의 작업 도구(room · room_put · room_comment)가 그 작업에만 열린다.
ALTER TABLE task.chats ADD COLUMN room_id uuid;

-- migrate:down

ALTER TABLE task.chats DROP COLUMN room_id;
