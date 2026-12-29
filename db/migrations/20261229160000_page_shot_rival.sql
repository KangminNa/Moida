-- migrate:up
-- 후보마다 화면 사진 (2026-12-29, docs/허브.md 5t장): 같은 대화를 후보 여럿이 할 때 어느 후보가 찍었는지.
-- 후보의 일 id (task의 작업, 모듈 사이 외래키 없음). 후보가 아니면 비운다
ALTER TABLE hub.page_shots ADD COLUMN rival_id uuid;

-- migrate:down
ALTER TABLE hub.page_shots DROP COLUMN rival_id;
