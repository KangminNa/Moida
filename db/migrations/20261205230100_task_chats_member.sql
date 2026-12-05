-- migrate:up

-- 회원 대화 (작업장 W3c, 작업장.md 14.3): 대화 권한인 회원이 작업장에서 연 대화. 모듈 사이라 외래키 없이 값만.
-- 늘 작업장 범위이고, 회원 한 사람 × 작업 하나에 휴지통에 넣지 않은 대화 하나
ALTER TABLE task.chats ADD COLUMN member_id uuid;
ALTER TABLE task.chats ADD CONSTRAINT chats_member CHECK (member_id IS NULL OR room_only);
CREATE UNIQUE INDEX chats_member_talk ON task.chats (room_id, member_id)
  WHERE member_id IS NOT NULL AND deleted_at IS NULL;

-- migrate:down

DROP INDEX task.chats_member_talk;
ALTER TABLE task.chats DROP CONSTRAINT chats_member;
ALTER TABLE task.chats DROP COLUMN member_id;
