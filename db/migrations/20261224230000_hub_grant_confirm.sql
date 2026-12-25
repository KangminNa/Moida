-- migrate:up
-- 권한은 그 컴퓨터에서 한 번 더 허용해야 켜진다 (2026-12-25, docs/허브.md 5z-4장).
-- confirmed_at이 NULL이면 그 컴퓨터 앞의 사람이 앱에서 답하기를 기다리는 권한이다. 이미 준 권한은 허용한 것으로 둔다
ALTER TABLE hub.grants ADD COLUMN confirmed_at timestamptz;
UPDATE hub.grants SET confirmed_at = created_at;
-- 앱이 이 확인을 할 줄 아는가 (hello의 confirms). NULL · false면 옛 앱이라 준 때 바로 켜진다
ALTER TABLE hub.hubs ADD COLUMN confirms boolean;

-- migrate:down
-- 답을 받지 못한 권한이 켜진 채로 남지 않게 거둔다
UPDATE hub.grants SET revoked_at = now() WHERE confirmed_at IS NULL AND revoked_at IS NULL;
ALTER TABLE hub.grants DROP COLUMN confirmed_at;
ALTER TABLE hub.hubs DROP COLUMN confirms;
