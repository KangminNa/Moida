-- migrate:up
-- M1 (2026-12-06, docs/MCP.md 9장): GitHub MCP는 읽기 전용 주소로. 에이전트가 MCP로 PR을 머지해 승인(원칙 7)을
-- 건너뛰지 못하게. 토큰은 그대로 두고(같은 서버), 다른 도구 목록이라 승인한 목록은 처음부터 (주소를 고칠 때와 같다)
UPDATE task.external_tools
SET url = 'https://api.githubcopilot.com/mcp/readonly',
    catalog = '[]'::jsonb,
    catalog_pending = NULL,
    catalog_changed_at = NULL,
    updated_at = now(),
    version = version + 1
WHERE transport = 'http'
  AND url IN ('https://api.githubcopilot.com/mcp', 'https://api.githubcopilot.com/mcp/');

-- migrate:down
-- 되돌리지 않는다: 쓰기 주소로 돌리면 승인 없는 머지 길이 다시 열린다
SELECT 1;
