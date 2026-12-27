-- migrate:up
-- 새 쪽지가 오면 읽고 할 일 정리하기 (2026-12-27, docs/허브.md 8p장). 확인은 그 컴퓨터의 앱이 AI 없이 한다.
-- 여기에는 어느 사이트의 어느 읽기 API를 몇 분마다 보는지만 있다. 읽은 글 · 읽은 번호는 앱을 떠나지 않는다
CREATE TABLE hub.site_flows (
  -- 앱이 정한 id. 같은 사이트 · 이름을 다시 켜면 같은 id다
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 새것이 오면 회차를 넣는 대화 (task.chats, 모듈이 달라 외래키 없음)
  chat_id uuid NOT NULL,
  site text NOT NULL CHECK (char_length(site) BETWEEN 1 AND 253),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- 목록을 읽는 배운 API의 이름과 새것을 가리는 칸 (items[].id)
  api text NOT NULL CHECK (char_length(api) BETWEEN 1 AND 40),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 200),
  every_minutes integer NOT NULL CHECK (every_minutes BETWEEN 5 AND 60),
  is_on boolean NOT NULL DEFAULT true,
  state text NOT NULL DEFAULT 'watching' CHECK (state IN ('watching', 'paused', 'off', 'stopped')),
  -- 쉬거나 멈춘 까닭 (login · tab · chrome · changed …)
  reason text CHECK (char_length(reason) BETWEEN 1 AND 40),
  -- 웹에서 바꾼 것을 앱에 알렸는가
  told boolean NOT NULL DEFAULT true,
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX site_flows_hub ON hub.site_flows (hub_id) WHERE removed_at IS NULL OR NOT told;

-- 계기 arrive: 앱이 새것을 알리면 돈다. flow_id는 hub.site_flows의 id (모듈이 달라 외래키 없음)
ALTER TABLE task.schedules ADD COLUMN flow_id uuid;
ALTER TABLE task.schedules DROP CONSTRAINT schedules_trigger_check;
ALTER TABLE task.schedules ADD CONSTRAINT schedules_trigger_check
  CHECK (trigger IN ('time', 'manual', 'after', 'arrive'));
ALTER TABLE task.schedules ADD CONSTRAINT schedules_arrive_trigger
  CHECK ((trigger = 'arrive') = (flow_id IS NOT NULL) AND (flow_id IS NULL OR destination = 'chat'));
CREATE UNIQUE INDEX schedules_flow ON task.schedules (flow_id) WHERE flow_id IS NOT NULL;

-- migrate:down
DELETE FROM task.schedules WHERE trigger = 'arrive';
DROP INDEX task.schedules_flow;
ALTER TABLE task.schedules DROP CONSTRAINT schedules_arrive_trigger;
ALTER TABLE task.schedules DROP CONSTRAINT schedules_trigger_check;
ALTER TABLE task.schedules ADD CONSTRAINT schedules_trigger_check
  CHECK (trigger = ANY (ARRAY['time'::text, 'manual'::text, 'after'::text]));
ALTER TABLE task.schedules DROP COLUMN flow_id;
DROP TABLE hub.site_flows;
