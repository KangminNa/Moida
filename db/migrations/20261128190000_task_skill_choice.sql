-- migrate:up
-- 역할마다 스킬을 키운다 (2026-11-28, 사용자 "각각의 에이전트들이 알맞은 스킬을 찾거나 만들 수 있도록 점수까지",
-- "결국 디자인은 디자인을 위한 스킬을 계속 찾거나 만들어서 활용할 수 있게 각자 성장하는").
-- 일 종류의 기본 스킬(task-kinds.json)은 그대로 늘 실리고, 일꾼은 지시문의 "쓸 수 있는 스킬"(자기 역할의 스킬을 점수순으로 먼저)에서
-- 더 고른다 (MCP use_skill). 고른 것은 skill_uses에 남아(추가만) 스킬 × 역할 × 버전의 점수가 된다. 스킬의 역할은 SKILL.md 앞부분의 moida-roles.
-- 쓸 스킬이 없거나 부족하면 일꾼이 새 스킬 · 있는 스킬의 새 버전 · 안 쓰는 스킬 내리기를 제안하고(propose_skill → skill_drafts,
-- 바깥 공개 스킬을 고쳐 왔으면 출처 주소와 함께), 그 일이 끝난 뒤 관리자가 스킬 메뉴에서 받아들여야 바뀐다 (원칙 3 · 7).
-- 받아들이기 전 본문은 일꾼에게 실리지 않는다.

-- 일꾼이 만든 스킬은 저장소 버전이 없다: 바탕(based_on)이 비어 있는 콘솔 버전
ALTER TABLE task.skill_revisions ALTER COLUMN based_on DROP NOT NULL;
-- 내린 스킬은 일꾼의 스킬 목록 · use_skill에서 빠진다 (버전 · 기록은 그대로, 관리자가 되살린다)
ALTER TABLE task.skills ADD COLUMN retired_at timestamptz;

-- 일 하나가 고른 스킬 (같은 일에 같은 스킬은 한 번)
CREATE TABLE task.skill_uses (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id    uuid NOT NULL,
  task_id     uuid NOT NULL REFERENCES task.tasks(id),
  agent_id    uuid NOT NULL REFERENCES task.agents(id),
  skill       text NOT NULL CHECK (skill ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  source      text NOT NULL CHECK (source IN ('repo', 'console')),
  revision    int CHECK (revision > 0),                               -- 콘솔 버전 번호 (저장소 버전이면 비움)
  hash        text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT skill_uses_once UNIQUE (task_id, skill),
  CONSTRAINT skill_uses_revision CHECK ((source = 'console') = (revision IS NOT NULL))
);
-- 점수: 공간의 최근 기간 고른 스킬 (SkillUseQuery)
CREATE INDEX skill_uses_space_idx ON task.skill_uses (space_id, created_at);
CREATE TRIGGER skill_uses_append_only
  BEFORE UPDATE OR DELETE ON task.skill_uses
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 일꾼이 제안한 스킬 바꾸기 (write: 새 스킬이나 있는 스킬의 새 SKILL.md, retire: 내리기). 글은 처음 그대로, 상태만 바뀐다
CREATE TABLE task.skill_drafts (
  id           uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id     uuid NOT NULL,
  task_id      uuid NOT NULL REFERENCES task.tasks(id),
  agent_id     uuid NOT NULL REFERENCES task.agents(id),
  request_id   uuid NOT NULL,
  action       text NOT NULL CHECK (action IN ('write', 'retire')),
  name         text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  roles        text[] NOT NULL DEFAULT '{}',                           -- 키우는 역할 (agent-roles.json의 키, 비면 모두)
  description  text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 1024),  -- write: 언제 쓰는지, retire: 내리는 까닭
  body         text CHECK (octet_length(body) BETWEEN 1 AND 98304),  -- SKILL.md의 앞부분 밑 (파일 하나 96KB)
  source_url   text CHECK (source_url ~ '^https?://' AND char_length(source_url) <= 500),  -- 바깥 공개 스킬을 고쳐 왔으면 그 출처
  base_hash    text CHECK (base_hash ~ '^[0-9a-f]{64}$'),            -- 있는 스킬을 바꿨으면 그때 버전의 해시 (새 스킬이면 비움)
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'adopted', 'dismissed')),
  revision     int CHECK (revision > 0),                               -- 받아들여 생긴 콘솔 버전 (write)
  decided_at   timestamptz,
  version      int NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT skill_drafts_request UNIQUE (task_id, request_id),
  CONSTRAINT skill_drafts_body CHECK ((action = 'write') = (body IS NOT NULL)),
  CONSTRAINT skill_drafts_decided CHECK ((status = 'open') = (decided_at IS NULL))
);
-- 스킬 메뉴의 제안 목록 (공간 · 상태 · 최근 것부터)
CREATE INDEX skill_drafts_space_idx ON task.skill_drafts (space_id, status, created_at);

CREATE FUNCTION task.skill_drafts_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.body IS DISTINCT FROM OLD.body OR NEW.base_hash IS DISTINCT FROM OLD.base_hash
    OR NEW.action IS DISTINCT FROM OLD.action OR NEW.roles IS DISTINCT FROM OLD.roles
    OR NEW.source_url IS DISTINCT FROM OLD.source_url
    OR NEW.task_id IS DISTINCT FROM OLD.task_id OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION '제안한 스킬의 글은 바꾸지 않아요 (새로 제안해요)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER skill_drafts_fixed
  BEFORE UPDATE ON task.skill_drafts
  FOR EACH ROW EXECUTE FUNCTION task.skill_drafts_fixed();
CREATE TRIGGER skill_drafts_no_delete
  BEFORE DELETE ON task.skill_drafts
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE task.skill_drafts;
DROP FUNCTION task.skill_drafts_fixed();
DROP TABLE task.skill_uses;
ALTER TABLE task.skills DROP COLUMN retired_at;
ALTER TABLE task.skill_revisions ALTER COLUMN based_on SET NOT NULL;
