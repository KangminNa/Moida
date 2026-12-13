-- migrate:up
-- 커넥터의 요청 권한 (2026-12-13, docs/MCP.md 8장): 추천 커넥터가 정한 OAuth 범위. 비면 보호된 자원 정보의 scopes_supported 전부.
-- Google 캘린더처럼 서버가 공유 설정까지 알려 주는 곳은 쓸 만큼만 묻는다. 주소가 바뀌면 비운다 (ExternalTool)
ALTER TABLE task.external_tools ADD COLUMN oauth_scope text
  CHECK (oauth_scope IS NULL OR length(oauth_scope) BETWEEN 1 AND 1000);

-- migrate:down
ALTER TABLE task.external_tools DROP COLUMN oauth_scope;
