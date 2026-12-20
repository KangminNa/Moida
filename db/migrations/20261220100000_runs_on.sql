-- migrate:up
-- M2 앱 안의 Moda (2026-12-20, docs/허브.md 5h): 생각은 세션을 쥔 컴퓨터에서, 세션은 서버가.
-- 대화의 대상 컴퓨터(chats.target_hub_id)가 있으면 그 대화의 일반 일(general)은 그 컴퓨터의 Moida 앱 러너가 빌린다.
-- runs_on: 허브 id (hub 모듈의 id를 값으로만, 모듈 사이 외래키 없음). null이면 서버 러너
ALTER TABLE task.tasks ADD COLUMN runs_on uuid;
CREATE INDEX tasks_runs_on ON task.tasks (space_id, runs_on) WHERE runs_on IS NOT NULL AND status = 'queued';

-- 러너가 어느 컴퓨터(허브)의 앱인가. 허브 기기 토큰으로 일을 빌리는 러너만 값이 있다
ALTER TABLE task.runners ADD COLUMN hub_id uuid;
CREATE INDEX runners_hub ON task.runners (hub_id) WHERE hub_id IS NOT NULL;

-- Moida 앱의 기기(권한 hub)가 Moda를 돌린다: 일 빌리기(run). 빌리는 일은 그 컴퓨터를 대상으로 한 대화의 일뿐이다 (lockNext)
ALTER TABLE account.devices DROP CONSTRAINT devices_hub_only;
UPDATE account.devices SET scopes = array_append(scopes, 'run')
  WHERE 'hub' = ANY (scopes) AND NOT ('run' = ANY (scopes));
ALTER TABLE account.devices ADD CONSTRAINT devices_hub_only
  CHECK (NOT ('hub' = ANY (scopes)) OR scopes <@ ARRAY['hub', 'sessions', 'delegate', 'run']);

-- migrate:down
ALTER TABLE account.devices DROP CONSTRAINT devices_hub_only;
UPDATE account.devices SET scopes = array_remove(scopes, 'run') WHERE 'hub' = ANY (scopes);
ALTER TABLE account.devices ADD CONSTRAINT devices_hub_only
  CHECK (NOT ('hub' = ANY (scopes)) OR scopes <@ ARRAY['hub', 'sessions', 'delegate']);
DROP INDEX task.runners_hub;
ALTER TABLE task.runners DROP COLUMN hub_id;
DROP INDEX task.tasks_runs_on;
ALTER TABLE task.tasks DROP COLUMN runs_on;
