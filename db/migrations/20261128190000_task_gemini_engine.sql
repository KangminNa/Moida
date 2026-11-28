-- migrate:up
-- 엔진 gemini (2026-11-28, 사용자 "코덱스랑 제미나이랑 코파일럿까지 등록해서 쓸 수 있을라나"): Gemini CLI(@google/gemini-cli)를
-- 엔진 목록(task/engines.json)에 더해 세 값 목록을 넓힌다. 로그인은 Gemini API 키 하나(콘솔에 넣거나 러너의 GEMINI_API_KEY)이고
-- 웹 로그인은 없다. Copilot CLI는 실행 옵션 · 출력 모양을 확인하지 못해 넣지 않았다 (기획서 결정 기록)
ALTER TABLE task.agents DROP CONSTRAINT agents_tool_check;
ALTER TABLE task.agents ADD CONSTRAINT agents_tool_check CHECK (tool IN ('claude', 'codex', 'gemini'));
ALTER TABLE task.ai_logins DROP CONSTRAINT ai_logins_tool_check;
ALTER TABLE task.ai_logins ADD CONSTRAINT ai_logins_tool_check CHECK (tool IN ('claude', 'codex', 'gemini'));
ALTER TABLE task.plan_usage DROP CONSTRAINT plan_usage_tool_check;
ALTER TABLE task.plan_usage ADD CONSTRAINT plan_usage_tool_check CHECK (tool IN ('claude', 'codex', 'gemini'));

-- migrate:down
ALTER TABLE task.plan_usage DROP CONSTRAINT plan_usage_tool_check;
ALTER TABLE task.plan_usage ADD CONSTRAINT plan_usage_tool_check CHECK (tool IN ('claude', 'codex'));
ALTER TABLE task.ai_logins DROP CONSTRAINT ai_logins_tool_check;
ALTER TABLE task.ai_logins ADD CONSTRAINT ai_logins_tool_check CHECK (tool IN ('claude', 'codex'));
ALTER TABLE task.agents DROP CONSTRAINT agents_tool_check;
ALTER TABLE task.agents ADD CONSTRAINT agents_tool_check CHECK (tool IN ('claude', 'codex'));
