-- migrate:up
-- M3 손을 로컬로 (2026-12-20, docs/허브.md 5j): 앱 안의 Moda가 그 컴퓨터의 손을 앱의 로컬 MCP(pc_*)로 바로 쓴다.
-- 스크립트는 앱이 먼저 돌리고 기록(script.local → 사건)을 서버에 올린다. 서버가 원본이다 (원칙 1).
-- origin: server(Moda가 hub_*로 서버를 거쳐 맡김) · local(앱의 로컬 MCP로 바로)
ALTER TABLE hub.scripts ADD COLUMN origin text NOT NULL DEFAULT 'server'
  CHECK (origin IN ('server', 'local'));

-- migrate:down
ALTER TABLE hub.scripts DROP COLUMN origin;
