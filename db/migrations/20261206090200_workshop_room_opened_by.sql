-- migrate:up

-- C2 Moda 에이전트가 여는 작업 (docs/작업장.md 17.4, C-D4): 누가 열었는지. Moda 에이전트는 하루 10개까지 (room_open)
ALTER TABLE workshop.rooms
  ADD COLUMN opened_by text NOT NULL DEFAULT 'owner' CHECK (opened_by IN ('owner', 'agent'));
CREATE INDEX rooms_agent_opened ON workshop.rooms (space_id, created_at) WHERE opened_by = 'agent';

-- migrate:down
DROP INDEX workshop.rooms_agent_opened;
ALTER TABLE workshop.rooms DROP COLUMN opened_by;
