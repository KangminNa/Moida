-- migrate:up

-- 작업장 W1b-2 (docs/작업장.md 12.2): 결과물 · 판 · 댓글을 쓰기 시작한다.
-- 댓글도 공간을 갖는다: 고칠 때(끝냄) 공간과 id로 잠근다. 있는 줄은 작업의 공간으로 채운다
ALTER TABLE workshop.comments ADD COLUMN space_id uuid;
UPDATE workshop.comments c SET space_id = r.space_id FROM workshop.rooms r WHERE r.id = c.room_id;
ALTER TABLE workshop.comments ALTER COLUMN space_id SET NOT NULL;

-- 회원이 올린 파일의 크기 합 (회원마다 한도)
CREATE INDEX item_versions_member ON workshop.item_versions (by_id) WHERE by_kind = 'member';

-- migrate:down

DROP INDEX workshop.item_versions_member;
ALTER TABLE workshop.comments DROP COLUMN space_id;
