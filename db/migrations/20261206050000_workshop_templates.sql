-- migrate:up
-- W4a (docs/작업장.md 15.1): 템플릿 · 버전 · 작업이 고른 템플릿 · 끝낸 작업에서 온 새 버전 제안 · 글의 기계 검사.
-- templates: 공간마다 여러 개, 종류(post 글 · card 카드뉴스 · screen 화면)는 바꾸지 않는다. project_id는 task.projects의 id (모듈 사이라 외래키 없음, 비우면 공간 전체)
CREATE TABLE workshop.templates (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid,
  kind text NOT NULL CHECK (kind IN ('post', 'card', 'screen')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  last_n integer NOT NULL DEFAULT 0 CHECK (last_n >= 0),
  archived_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX templates_space ON workshop.templates (space_id, created_at);
CREATE FUNCTION workshop.template_kind_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind <> OLD.kind THEN RAISE EXCEPTION 'workshop.templates.kind는 바꾸지 않는다'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER templates_kind_fixed BEFORE UPDATE ON workshop.templates
  FOR EACH ROW EXECUTE FUNCTION workshop.template_kind_fixed();

-- 새 버전 제안: 작업(room)마다 템플릿마다 하나. 글 · 규칙 · 까닭은 고치지 않고 상태만 한 번 바뀐다 (엔티티가 지킨다)
CREATE TABLE workshop.template_proposals (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  template_id uuid NOT NULL REFERENCES workshop.templates (id),
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  task_id uuid,
  base_n integer NOT NULL CHECK (base_n >= 1),
  guide text NOT NULL CHECK (char_length(guide) <= 8000),
  rules jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(rules::text) <= 20000),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1000),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'rejected')),
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, template_id),
  CONSTRAINT template_proposals_decided CHECK ((state = 'pending') = (decided_at IS NULL))
);
CREATE INDEX template_proposals_pending ON workshop.template_proposals (space_id, created_at)
  WHERE state = 'pending';

-- 버전: 추가만 (원칙 2). guide는 지시문에 실리는 md, rules는 기계 검사(banned · minChars · maxChars · headingMax).
-- card는 html · css · 크기, screen은 css(토큰). 받아들인 제안이면 proposal_id
CREATE TABLE workshop.template_versions (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  template_id uuid NOT NULL REFERENCES workshop.templates (id),
  n integer NOT NULL CHECK (n >= 1),
  guide text NOT NULL DEFAULT '' CHECK (char_length(guide) <= 8000),
  rules jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(rules::text) <= 20000),
  html text CHECK (char_length(html) <= 200000),
  css text CHECK (char_length(css) <= 50000),
  width integer CHECK (width BETWEEN 100 AND 4000),
  height integer CHECK (height BETWEEN 100 AND 4000),
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'agent')),
  proposal_id uuid REFERENCES workshop.template_proposals (id),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, n)
);
CREATE TRIGGER template_versions_fixed BEFORE UPDATE OR DELETE ON workshop.template_versions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 작업이 고른 템플릿 (3개까지, 서비스가 센다). 고르기는 판이 아니라 덮어쓴다
CREATE TABLE workshop.room_templates (
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  template_id uuid NOT NULL REFERENCES workshop.templates (id),
  space_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, template_id)
);

-- 글 버전의 기계 검사 (AI 없음): 버전 × 템플릿 버전마다 한 줄, 추가만. issues는 [{ code, message }]
CREATE TABLE workshop.version_checks (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  item_version_id uuid NOT NULL REFERENCES workshop.item_versions (id),
  template_version_id uuid NOT NULL REFERENCES workshop.template_versions (id),
  issues jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(issues) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_version_id, template_version_id)
);
CREATE TRIGGER version_checks_fixed BEFORE UPDATE OR DELETE ON workshop.version_checks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 작업을 끝내면(보관) 템플릿 새 버전 제안 일을 연다 (기본 켜짐)
ALTER TABLE workshop.rooms ADD COLUMN retro boolean NOT NULL DEFAULT true;

-- migrate:down
ALTER TABLE workshop.rooms DROP COLUMN retro;
DROP TABLE workshop.version_checks;
DROP TABLE workshop.room_templates;
DROP TABLE workshop.template_versions;
DROP TABLE workshop.template_proposals;
DROP TABLE workshop.templates;
DROP FUNCTION workshop.template_kind_fixed();
