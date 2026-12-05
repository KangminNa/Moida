-- migrate:up

-- 작업장 범위의 대화 (W3b, 작업장.md 6.1): 회원의 요청으로 열린 대화. 그 회차 · 하위 작업의 작업 토큰은
-- 작업장 도구와 맡기기 · 계획 도구만 쓰고, 나에 대한 기록 · 보관함 · 커넥터를 받지 않는다
ALTER TABLE task.chats ADD COLUMN room_only boolean NOT NULL DEFAULT false;
ALTER TABLE task.chats ADD CONSTRAINT chats_room_only CHECK (NOT room_only OR room_id IS NOT NULL);

-- migrate:down

ALTER TABLE task.chats DROP CONSTRAINT chats_room_only;
ALTER TABLE task.chats DROP COLUMN room_only;
