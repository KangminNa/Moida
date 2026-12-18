-- migrate:up
-- T7 허브 앱에서 바로 시키기 (2026-12-18, docs/허브.md 8d장). 허브 기기도 확장처럼 Moda에게 맡긴다 (ask_agent · agent_updates).
-- 허브 기기의 권한 모양을 넓히고 이미 있는 허브 기기에 delegate를 더한다
ALTER TABLE account.devices DROP CONSTRAINT devices_hub_only;
UPDATE account.devices SET scopes = array_append(scopes, 'delegate')
  WHERE 'hub' = ANY (scopes) AND NOT ('delegate' = ANY (scopes));
ALTER TABLE account.devices ADD CONSTRAINT devices_hub_only
  CHECK (NOT ('hub' = ANY (scopes)) OR scopes <@ ARRAY['hub', 'sessions', 'delegate']);

-- migrate:down
ALTER TABLE account.devices DROP CONSTRAINT devices_hub_only;
UPDATE account.devices SET scopes = array_remove(scopes, 'delegate') WHERE 'hub' = ANY (scopes);
ALTER TABLE account.devices ADD CONSTRAINT devices_hub_only
  CHECK (NOT ('hub' = ANY (scopes)) OR scopes <@ ARRAY['hub', 'sessions']);
