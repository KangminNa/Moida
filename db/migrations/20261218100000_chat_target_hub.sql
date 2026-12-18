-- migrate:up
-- T3 대화의 대상 컴퓨터 (2026-12-18, docs/허브.md 5b장). 비우면 이 서버에서 한다.
-- 허브(hub.hubs)를 가리키지만 모듈 사이라 외래키를 두지 않는다. 허브를 지우면 hub_run이 "없는 컴퓨터"로 거절한다
ALTER TABLE task.chats ADD COLUMN target_hub_id uuid;

-- migrate:down
ALTER TABLE task.chats DROP COLUMN target_hub_id;
