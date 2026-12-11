-- migrate:up
-- 바깥 에이전트 (2026-12-11 O1, docs/운영.md 13.8): 다른 회사의 에이전트(Claude Duet · ChatGPT Dots · Gemini 등)를
-- Moda 아래 에이전트 한 줄(task.agents)로 두고, 그 에이전트에게 닿는 길을 여기에 적는다.
-- 길은 API → MCP → 브라우저 차례로 쓸 수 있는 첫 것 (원칙 9). 브라우저 길은 관리자가 켜야 열린다
CREATE TABLE task.outside_agents (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  agent_id uuid NOT NULL REFERENCES task.agents(id),
  service text NOT NULL CHECK (service IN ('claude_duet', 'chatgpt_dots', 'gemini', 'other')),
  api_connector_id uuid REFERENCES task.api_connectors(id) ON DELETE SET NULL,
  external_tool_id uuid REFERENCES task.external_tools(id) ON DELETE SET NULL,
  -- browser-tabs 플러그인의 사이트 (다른 표라 외래키 없음, 러너가 일을 시작하며 확인한다)
  site_id uuid,
  browser_on boolean NOT NULL DEFAULT false,
  -- 비공개 참조를 넘겨도 되는가 (넘기면 다른 회사의 서버로 간다)
  private_refs boolean NOT NULL DEFAULT false,
  daily_max integer NOT NULL DEFAULT 20 CHECK (daily_max BETWEEN 1 AND 200),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outside_agents_agent UNIQUE (agent_id),
  CONSTRAINT outside_agents_browser_site CHECK (NOT browser_on OR site_id IS NOT NULL)
);
CREATE INDEX outside_agents_space ON task.outside_agents (space_id);

-- migrate:down
DROP TABLE task.outside_agents;
