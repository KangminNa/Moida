-- migrate:up
-- 되풀이된 지적을 규칙으로 (2026-12-27, docs/세션.md 12장).
-- 세션이 조용해지면 서버 러너의 빠른 모델이 사람이 한 말만 읽고 "앞으로도 지킬 말"을 뽑는다. 처음이면 후보(candidate),
-- 다른 대화에서 또 말하거나 "항상 · 앞으로"라고 하면 켜짐(active), 새 말 · 사람이 끄면 off.
-- 글은 고치지 않는다: 고치면 앞줄을 끄고(replaced_by) 새 줄을 만든다
CREATE TABLE session.rules (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  -- 말한 사람 (비어 있으면 관리자)
  owner_id uuid,
  -- 두 사람이 같은 말을 해서 그 저장소의 팀 규칙이 되었나
  team boolean NOT NULL DEFAULT false,
  -- 지킬 자리: 저장소(github.com/owner/name) 또는 저장소를 모르는 폴더(dir:/경로). 비어 있으면 그 사람의 모든 일
  place text CHECK (length(place) BETWEEN 1 AND 500),
  rule text NOT NULL CHECK (length(rule) BETWEEN 1 AND 200),
  state text NOT NULL CHECK (state IN ('candidate', 'active', 'off')),
  written_by text NOT NULL CHECK (written_by IN ('ai', 'person')),
  active_at timestamptz,
  closed_by text CHECK (closed_by IN ('ai', 'person')),
  replaced_by uuid REFERENCES session.rules(id),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT rules_team CHECK (NOT team OR place IS NOT NULL),
  CONSTRAINT rules_active CHECK (state <> 'active' OR active_at IS NOT NULL),
  CONSTRAINT rules_closed CHECK ((state = 'off') = (closed_by IS NOT NULL)),
  CONSTRAINT rules_replaced CHECK (replaced_by IS NULL OR state = 'off')
);
CREATE INDEX rules_space ON session.rules (space_id, state, owner_id);
CREATE INDEX rules_replaced_by ON session.rules (replaced_by) WHERE replaced_by IS NOT NULL;

CREATE FUNCTION session.rules_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rule <> OLD.rule OR NEW.space_id <> OLD.space_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.place IS DISTINCT FROM OLD.place OR NEW.written_by <> OLD.written_by THEN
    RAISE EXCEPTION '규칙의 글 · 자리 · 말한 사람은 고치지 않아요. 새 줄을 만들어요';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rules_keep_text BEFORE UPDATE ON session.rules
  FOR EACH ROW EXECUTE FUNCTION session.rules_guard();
CREATE TRIGGER rules_keep BEFORE DELETE ON session.rules
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 규칙의 근거: 어느 세션의 몇 번째 회차에서 한 말인가. broken은 규칙이 켜진 뒤에 또 한 말. 추가만 한다
CREATE TABLE session.rule_proofs (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  rule_id uuid NOT NULL REFERENCES session.rules(id),
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  n integer NOT NULL CHECK (n > 0),
  -- 한 대화로 셀 것: Moda의 대화, 이어 연 세션이면 처음 세션
  talk_id uuid NOT NULL,
  owner_id uuid,
  kind text NOT NULL CHECK (kind IN ('said', 'broken')),
  said text NOT NULL CHECK (length(said) <= 200),
  said_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT rule_proofs_once UNIQUE (rule_id, session_id, n)
);
CREATE INDEX rule_proofs_session ON session.rule_proofs (session_id);
CREATE TRIGGER rule_proofs_append_only BEFORE UPDATE OR DELETE ON session.rule_proofs
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 규칙을 뽑으려고 세션을 어디까지 읽었나. id는 세션의 id다
CREATE TABLE session.rule_reads (
  id uuid PRIMARY KEY REFERENCES session.sessions(id),
  space_id uuid NOT NULL,
  -- 이 회차까지 읽었다
  to_n integer NOT NULL CHECK (to_n >= 0),
  state text NOT NULL CHECK (state IN ('taken', 'done')),
  -- 꺼낼 때 모델에게 준 것: { toN, rules: [규칙 id] }
  given jsonb,
  tries integer NOT NULL DEFAULT 0,
  -- 모델에게 물은 마지막 때 (하루 수를 센다)
  asked_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT rule_reads_given CHECK ((state = 'taken') = (given IS NOT NULL))
);
CREATE UNIQUE INDEX rule_reads_taken ON session.rule_reads (space_id) WHERE state = 'taken';
CREATE INDEX rule_reads_asked ON session.rule_reads (space_id, asked_at);

-- 세션의 저장소 (git remote에서 앱이 읽은 github.com/owner/name). 컴퓨터마다 폴더가 달라도 같은 저장소로 본다
ALTER TABLE session.sessions ADD COLUMN repo text CHECK (length(repo) BETWEEN 1 AND 200);
CREATE INDEX sessions_cwd_repo ON session.sessions (space_id, cwd) WHERE repo IS NOT NULL;

-- migrate:down
DROP INDEX session.sessions_cwd_repo;
ALTER TABLE session.sessions DROP COLUMN repo;
DROP TABLE session.rule_reads;
DROP TABLE session.rule_proofs;
DROP TABLE session.rules;
DROP FUNCTION session.rules_guard();
