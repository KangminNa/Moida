-- migrate:up
-- 서버 러너만 갖는 권한 server (2026-12-12 승인 흐름 검토): 서버 브라우저 일(browse)은 이 권한의 기기에게만 빌려준다.
-- 러너가 알리는 "브라우저 있음"이 아니라 기기의 권한으로 정한다 (sandbox와 같은 규칙). 관리자가 다른 기기에 줄 수 없다.
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'server', 'delegate', 'news', 'inbox']);
ALTER TABLE account.devices ADD CONSTRAINT devices_server_only
  CHECK (NOT ('server' = ANY(scopes)) OR scopes <@ ARRAY['run', 'server']);

-- 이미 연결된 서버 러너 (주인이 없고 도구 이름이 "서버 러너"인 기기, Device.forServerRunner)
UPDATE account.devices SET scopes = ARRAY['run', 'server']
WHERE user_id IS NULL AND meta->>'clientName' = '서버 러너' AND scopes = ARRAY['run'];

-- migrate:down
UPDATE account.devices SET scopes = array_remove(scopes, 'server') WHERE 'server' = ANY(scopes);
ALTER TABLE account.devices DROP CONSTRAINT devices_server_only;
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'delegate', 'news', 'inbox']);
