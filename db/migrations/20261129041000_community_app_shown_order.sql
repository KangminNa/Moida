-- migrate:up
-- 보인 순서 (2026-11-29): 같은 앱의 blog.app_code.shown이 늦게 · 거꾸로 · 두 번 와도 마지막으로 보인 버전을 따른다.
-- 버전 번호(seq)는 되돌리기에서 작아지므로 순서가 아니다. 사건의 order(앱 줄의 version: 보일 때마다 커진다)로 가린다.

-- 앱 데이터: 앱마다 마지막으로 맞춘 보인 순서 (표가 없는 버전도 순서를 남겨야 해서 표 줄이 아닌 앱 줄 하나)
CREATE TABLE community.app_table_marks (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id    uuid NOT NULL,
  app_id      uuid NOT NULL UNIQUE,
  shown_order integer NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     integer NOT NULL DEFAULT 1
);

-- 앱 함수: 묶음 줄에 마지막으로 맞춘 보인 순서 (배포 전 줄은 NULL: 순서 없는 옛 사건만 받던 때)
ALTER TABLE community.app_functions ADD COLUMN shown_order integer;

-- migrate:down
ALTER TABLE community.app_functions DROP COLUMN shown_order;
DROP TABLE community.app_table_marks;
