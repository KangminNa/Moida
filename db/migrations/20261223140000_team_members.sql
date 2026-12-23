-- migrate:up
-- O5a 팀원과 세션 공개 (2026-12-23, docs/팀.md). 서버 하나 = 팀 하나.
-- 세션 · 대화 · 컴퓨터는 팀 전체가 보고, 누구의 것인지는 owner_id로 안다. 비어 있으면 관리자(서버)의 것이다

-- 팀원 자리: 내보내면 지우지 않고 끝난 때를 적는다 (그 사람이 남긴 세션의 이름이 남게)
ALTER TABLE account.space_members ADD COLUMN ended_at timestamptz;
ALTER TABLE account.space_members ADD CONSTRAINT space_members_owner_stays
  CHECK (role <> 'owner' OR ended_at IS NULL);

-- 초대 링크: 토큰은 해시만. 7일 안에 한 번
CREATE TABLE account.invites (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES account.spaces(id),
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES account.users(id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by uuid REFERENCES account.users(id),
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT invites_used CHECK ((used_at IS NULL) = (used_by IS NULL)),
  CONSTRAINT invites_one_end CHECK (used_at IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX invites_space ON account.invites (space_id, created_at DESC);
CREATE INDEX invites_created_by ON account.invites (created_by);
CREATE INDEX invites_used_by ON account.invites (used_by);

ALTER TABLE hub.hubs ADD COLUMN owner_id uuid;
ALTER TABLE session.sessions ADD COLUMN owner_id uuid;
ALTER TABLE task.chats ADD COLUMN owner_id uuid;
ALTER TABLE task.tasks ADD COLUMN owner_id uuid;

-- 팀원의 대화는 늘 그 사람의 컴퓨터에서, 팀원의 일은 서버(관리자의 구독)에서 돌지 않는다
ALTER TABLE task.chats ADD CONSTRAINT chats_member_on_hub
  CHECK (owner_id IS NULL OR target_hub_id IS NOT NULL);
ALTER TABLE task.tasks ADD CONSTRAINT tasks_member_on_hub
  CHECK (owner_id IS NULL OR runs_on IS NOT NULL);

-- 일의 주인은 넣는 쪽이 정하지 않는다: 위 작업, 없으면 그 대화에서 물려받는다 (빠뜨리는 길이 없게)
CREATE FUNCTION task.inherit_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    SELECT owner_id INTO NEW.owner_id FROM task.tasks WHERE id = NEW.parent_id;
  ELSIF NEW.request_id ~ '^chat:[0-9a-f-]{36}:' THEN
    SELECT owner_id INTO NEW.owner_id FROM task.chats
      WHERE id = substring(NEW.request_id FROM 6 FOR 36)::uuid AND space_id = NEW.space_id;
  ELSE
    NEW.owner_id := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_inherit_owner BEFORE INSERT ON task.tasks
  FOR EACH ROW EXECUTE FUNCTION task.inherit_owner();

-- migrate:down
DROP TRIGGER tasks_inherit_owner ON task.tasks;
DROP FUNCTION task.inherit_owner();
ALTER TABLE task.tasks DROP CONSTRAINT tasks_member_on_hub, DROP COLUMN owner_id;
ALTER TABLE task.chats DROP CONSTRAINT chats_member_on_hub, DROP COLUMN owner_id;
ALTER TABLE session.sessions DROP COLUMN owner_id;
ALTER TABLE hub.hubs DROP COLUMN owner_id;
DROP TABLE account.invites;
ALTER TABLE account.space_members DROP CONSTRAINT space_members_owner_stays, DROP COLUMN ended_at;
