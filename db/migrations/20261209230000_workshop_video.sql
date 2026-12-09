-- migrate:up

-- 영상 작업 (2026-12-09, docs/작업장.md 21장): 작업 종류 video와 결과물 종류 video (mp4 · webm 한 파일이 한 버전).
-- 영상은 코드 러너 칸에서 ffmpeg로 만들고, 에이전트가 room_put의 output_id로 버전을 쌓는다
ALTER TABLE workshop.rooms DROP CONSTRAINT rooms_kind_check;
ALTER TABLE workshop.rooms
  ADD CONSTRAINT rooms_kind_check CHECK (kind IN ('blog', 'design', 'code', 'browser', 'video'));
ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft', 'penpot', 'card', 'link', 'video'));

-- migrate:down

ALTER TABLE workshop.items DROP CONSTRAINT items_kind_check;
ALTER TABLE workshop.items
  ADD CONSTRAINT items_kind_check CHECK (kind IN ('post', 'file', 'draft', 'penpot', 'card', 'link'));
ALTER TABLE workshop.rooms DROP CONSTRAINT rooms_kind_check;
ALTER TABLE workshop.rooms
  ADD CONSTRAINT rooms_kind_check CHECK (kind IN ('blog', 'design', 'code', 'browser'));
