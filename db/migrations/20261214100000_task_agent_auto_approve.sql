-- migrate:up
-- 자동 모드 (2026-12-14, 원칙 7): 켜면 Moda가 프리셋 MCP 붙이기 · 읽기만 하는 API 붙이기도 승인한다.
-- 대표(Moda)만 켤 수 있고, 관리자만 바꾼다 (Moda의 propose_setting 칸에 없다)
ALTER TABLE task.agents ADD COLUMN auto_approve boolean NOT NULL DEFAULT false;
ALTER TABLE task.agents ADD CONSTRAINT agents_auto_approve_lead CHECK (NOT auto_approve OR lead);

-- migrate:down
ALTER TABLE task.agents DROP CONSTRAINT agents_auto_approve_lead;
ALTER TABLE task.agents DROP COLUMN auto_approve;
