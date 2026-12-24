-- migrate:up
-- 앱이 할 줄 아는 일을 표에 둔다 (2026-12-24, docs/허브.md 5s · 5t장).
-- 나눈 일 · 후보의 사본을 만들고 합칠 줄 아는가 (hello의 parts). 서버 프로세스의 메모리에만 두면 이벤트를 처리하는
-- 에이전트 프로세스가 늘 "꺼짐"으로 본다. 앱이 붙을 때마다 그 앱의 답으로 덮어쓴다 (앱을 내리거나 올려도 맞는다).
-- NULL은 아직 알리지 않음 (이 칸보다 먼저 있던 줄)
ALTER TABLE hub.hubs ADD COLUMN parts boolean;
-- 멈춘 스크립트를 앱에 다시 알릴 때 (최근에 멈춘 것부터 몇 개)
CREATE INDEX scripts_hub_stopped ON hub.scripts (hub_id, ended_at DESC) WHERE status = 'stopped';

-- migrate:down
DROP INDEX hub.scripts_hub_stopped;
ALTER TABLE hub.hubs DROP COLUMN parts;
