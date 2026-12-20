-- migrate:up
-- 기기 권한 memory (B1, docs/세션.md 7b): 공간의 세션 정리본 줄을 읽기만 한다 (session_find · outline · read).
-- 관리자가 기기 메뉴에서 켜거나 승인 화면의 "전부" 묶음으로 준다
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'server', 'delegate', 'news', 'inbox', 'sessions', 'hub', 'memory']);

-- migrate:down
UPDATE account.devices SET scopes = array_remove(scopes, 'memory') WHERE 'memory' = ANY (scopes);
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'server', 'delegate', 'news', 'inbox', 'sessions', 'hub']);
