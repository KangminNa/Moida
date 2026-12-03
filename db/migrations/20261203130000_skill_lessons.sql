-- migrate:up
-- 배운 규칙을 스킬의 교훈 줄로 합친다 (Moida 2 S4c, docs/운영.md 5.1 · 5.4).
-- 배운 규칙(learned_rules) · 규칙 세기(rule_marks)는 지운다: 기존 데이터는 옮기지 않는다 (D2).
-- 교훈은 스킬 이름에 붙는 한 줄(<스킬>/L<n>)이고, 러너에게 줄 때 SKILL.md의 "## 교훈"에 얹는다.
-- 글 · 스킬 · 번호는 처음 그대로다 (원칙 2): 고치기 · 합치기는 새 줄을 만들고 옛 줄을 내려 새 줄을 가리킨다.
-- 같은 교훈이 두 번 나와야(seen 2) 쓰는 줄(active)이 된다 (5.2의 4). 해로움이 많은 줄은 서버가 내린다.
-- 스킬의 시범 앞 시험(5.2의 5): skills.pilot_phase — trial(골든 과제로 지금 판과 견주는 중) · share(일의 20% 시범)

DROP TABLE task.rule_marks;
DROP TABLE task.learned_rules;
DROP FUNCTION task.learned_rules_fixed();

CREATE TABLE task.skill_lessons (
    id uuid DEFAULT platform.uuid_v7() NOT NULL PRIMARY KEY,
    space_id uuid NOT NULL,
    skill text NOT NULL CHECK (skill ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
    seq integer NOT NULL CHECK (seq >= 1),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
    status text DEFAULT 'candidate' NOT NULL CHECK (status IN ('candidate', 'active', 'retired')),
    seen integer DEFAULT 1 NOT NULL CHECK (seen >= 1),
    helpful integer DEFAULT 0 NOT NULL CHECK (helpful >= 0),
    harmful integer DEFAULT 0 NOT NULL CHECK (harmful >= 0),
    source_task_id uuid REFERENCES task.tasks(id),
    written_by text DEFAULT 'ai' NOT NULL CHECK (written_by IN ('ai', 'owner')),
    replaced_by uuid REFERENCES task.skill_lessons(id),
    version integer DEFAULT 1 NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    retired_at timestamptz,
    CONSTRAINT skill_lessons_retired CHECK ((status = 'retired') = (retired_at IS NOT NULL)),
    CONSTRAINT skill_lessons_seq UNIQUE (space_id, skill, seq)
);
CREATE INDEX skill_lessons_live_idx ON task.skill_lessons (space_id, skill, status);

CREATE FUNCTION task.skill_lessons_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.skill IS DISTINCT FROM OLD.skill
    OR NEW.seq IS DISTINCT FROM OLD.seq OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR NEW.written_by IS DISTINCT FROM OLD.written_by THEN
    RAISE EXCEPTION '교훈의 글 · 스킬은 바꾸지 않아요 (새 줄로 고쳐요)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER skill_lessons_fixed BEFORE UPDATE ON task.skill_lessons
  FOR EACH ROW EXECUTE FUNCTION task.skill_lessons_fixed();
CREATE TRIGGER skill_lessons_no_delete BEFORE DELETE ON task.skill_lessons
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 교훈 세기의 근거 (추가만): 판정 작업 · 관리자의 수정 요청마다 한 번
CREATE TABLE task.skill_lesson_marks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL PRIMARY KEY,
    space_id uuid NOT NULL,
    lesson_id uuid NOT NULL REFERENCES task.skill_lessons(id),
    source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 200),
    mark text NOT NULL CHECK (mark IN ('helpful', 'harmful')),
    task_id uuid REFERENCES task.tasks(id),
    created_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT skill_lesson_marks_once UNIQUE (lesson_id, source)
);
CREATE INDEX skill_lesson_marks_space_idx ON task.skill_lesson_marks (space_id, created_at);
CREATE TRIGGER skill_lesson_marks_append_only BEFORE DELETE OR UPDATE ON task.skill_lesson_marks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

ALTER TABLE task.skills ADD COLUMN pilot_phase text;
UPDATE task.skills SET pilot_phase = 'share' WHERE pilot_revision IS NOT NULL;
ALTER TABLE task.skills
  ADD CONSTRAINT skills_pilot_phase_check CHECK (pilot_phase IN ('trial', 'share')),
  ADD CONSTRAINT skills_pilot_phase CHECK ((pilot_revision IS NULL) = (pilot_phase IS NULL));

-- migrate:down
ALTER TABLE task.skills DROP CONSTRAINT skills_pilot_phase, DROP CONSTRAINT skills_pilot_phase_check;
ALTER TABLE task.skills DROP COLUMN pilot_phase;
DROP TABLE task.skill_lesson_marks;
DROP TABLE task.skill_lessons;
DROP FUNCTION task.skill_lessons_fixed();

-- 지운 표를 baseline 그대로 되살린다 (데이터는 돌아오지 않는다)
CREATE FUNCTION task.learned_rules_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.scope IS DISTINCT FROM OLD.scope
    OR NEW.scope_key IS DISTINCT FROM OLD.scope_key OR NEW.seq IS DISTINCT FROM OLD.seq
    OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION '배운 규칙의 글 · 대상은 바꾸지 않아요 (새 규칙으로 고쳐요)';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE task.learned_rules (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    seq integer NOT NULL,
    scope text NOT NULL,
    scope_key text,
    body text NOT NULL,
    helpful integer DEFAULT 0 NOT NULL,
    harmful integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    approval_id uuid,
    replaced_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    CONSTRAINT learned_rules_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 300))),
    CONSTRAINT learned_rules_harmful_check CHECK ((harmful >= 0)),
    CONSTRAINT learned_rules_helpful_check CHECK ((helpful >= 0)),
    CONSTRAINT learned_rules_retired CHECK (((status = 'retired'::text) = (retired_at IS NOT NULL))),
    CONSTRAINT learned_rules_scope_check CHECK ((scope = ANY (ARRAY['all'::text, 'role'::text, 'app'::text]))),
    CONSTRAINT learned_rules_scope_key CHECK (((scope = 'all'::text) = (scope_key IS NULL))),
    CONSTRAINT learned_rules_scope_key_check CHECK (((char_length(scope_key) >= 1) AND (char_length(scope_key) <= 64))),
    CONSTRAINT learned_rules_seq_check CHECK ((seq >= 1)),
    CONSTRAINT learned_rules_status_check CHECK ((status = ANY (ARRAY['active'::text, 'retired'::text])))
);

CREATE TABLE task.rule_marks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    rule_id uuid NOT NULL,
    source text NOT NULL,
    mark text NOT NULL,
    task_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rule_marks_mark_check CHECK ((mark = ANY (ARRAY['helpful'::text, 'harmful'::text]))),
    CONSTRAINT rule_marks_source_check CHECK (((char_length(source) >= 1) AND (char_length(source) <= 200)))
);

ALTER TABLE ONLY task.learned_rules ADD CONSTRAINT learned_rules_pkey PRIMARY KEY (id);
ALTER TABLE ONLY task.learned_rules ADD CONSTRAINT learned_rules_seq UNIQUE (space_id, seq);
ALTER TABLE ONLY task.rule_marks ADD CONSTRAINT rule_marks_once UNIQUE (rule_id, source);
ALTER TABLE ONLY task.rule_marks ADD CONSTRAINT rule_marks_pkey PRIMARY KEY (id);
CREATE INDEX learned_rules_active_idx ON task.learned_rules USING btree (space_id, status, scope);
CREATE INDEX rule_marks_space_idx ON task.rule_marks USING btree (space_id, created_at);
CREATE TRIGGER learned_rules_fixed BEFORE UPDATE ON task.learned_rules FOR EACH ROW EXECUTE FUNCTION task.learned_rules_fixed();
CREATE TRIGGER learned_rules_no_delete BEFORE DELETE ON task.learned_rules FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
CREATE TRIGGER rule_marks_append_only BEFORE DELETE OR UPDATE ON task.rule_marks FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
ALTER TABLE ONLY task.learned_rules ADD CONSTRAINT learned_rules_approval_id_fkey FOREIGN KEY (approval_id) REFERENCES task.approvals(id);
ALTER TABLE ONLY task.learned_rules ADD CONSTRAINT learned_rules_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES task.learned_rules(id);
ALTER TABLE ONLY task.rule_marks ADD CONSTRAINT rule_marks_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES task.learned_rules(id);
ALTER TABLE ONLY task.rule_marks ADD CONSTRAINT rule_marks_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);
