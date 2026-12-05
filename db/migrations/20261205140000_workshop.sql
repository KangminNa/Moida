-- migrate:up

-- 작업장 W1b (docs/작업장.md 12.2): 모듈 workshop. 작업(room) 하나 = 사람과 에이전트가 함께 결과를 판으로 쌓는 곳.
-- 회원(account.members) · 프로젝트(task.projects)는 id만 갖는다 (모듈 사이 외래키 없음).
-- 승인은 참여할 때만: 주인이 보낸 초대가 승인이고, 참여 링크로 청한 것은 주인이 승인해야 active (W-D11).
CREATE SCHEMA workshop;

CREATE TABLE workshop.rooms (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid,
  kind text NOT NULL CHECK (kind IN ('blog', 'design')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  goal text NOT NULL DEFAULT '' CHECK (char_length(goal) <= 500),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- 목록: 공간 · 프로젝트마다 새것부터
CREATE INDEX rooms_space ON workshop.rooms (space_id, project_id, created_at DESC);

-- 작업 종류는 만들 때 정하고 바꾸지 않는다 (W-D16: 편집기가 다르다)
CREATE FUNCTION workshop.room_kind_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'workshop.rooms.kind는 바꾸지 않는다' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rooms_kind_fixed BEFORE UPDATE ON workshop.rooms
  FOR EACH ROW EXECUTE FUNCTION workshop.room_kind_fixed();

-- 참여: 회원 한 사람의 프로젝트 하나 또는 작업 하나의 권한 (W-D13: 작업의 참여가 프로젝트의 것보다 앞선다)
CREATE TABLE workshop.grants (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  member_id uuid,
  project_id uuid,
  room_id uuid REFERENCES workshop.rooms (id),
  role text NOT NULL CHECK (role IN ('view', 'comment', 'edit', 'request', 'talk')),
  state text NOT NULL CHECK (state IN ('invited', 'requested', 'active', 'declined', 'left')),
  via text NOT NULL CHECK (via IN ('invite', 'link')),
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT grants_target CHECK ((project_id IS NULL) <> (room_id IS NULL)),
  CONSTRAINT grants_member CHECK (member_id IS NOT NULL OR state IN ('invited', 'left'))
);
-- 살아 있는 참여는 (회원, 대상)마다 하나
CREATE UNIQUE INDEX grants_live ON workshop.grants (member_id, coalesce(project_id, room_id))
  WHERE member_id IS NOT NULL AND state IN ('requested', 'active');
-- 참여 목록 (대상마다) · 내 참여 (회원마다)
CREATE INDEX grants_room ON workshop.grants (room_id) WHERE room_id IS NOT NULL;
CREATE INDEX grants_project ON workshop.grants (space_id, project_id) WHERE project_id IS NOT NULL;
CREATE INDEX grants_mine ON workshop.grants (member_id) WHERE member_id IS NOT NULL AND state = 'active';

-- 초대: 메일로 보낸 한 번 쓰는 링크. 토큰은 해시만, 받으면 주소를 지운다
CREATE TABLE workshop.invites (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  grant_id uuid NOT NULL REFERENCES workshop.grants (id),
  email text CHECK (char_length(email) <= 254),
  email_key text CHECK (char_length(email_key) <= 254),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invites_used CHECK (used_at IS NULL OR (email IS NULL AND email_key IS NULL))
);
CREATE UNIQUE INDEX invites_token ON workshop.invites (token_hash);
CREATE UNIQUE INDEX invites_grant ON workshop.invites (grant_id);

-- 참여 링크: 주인이 나눈 링크로 회원이 참여를 청한다. 대상마다 살아 있는 것 하나
CREATE TABLE workshop.join_links (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid,
  room_id uuid REFERENCES workshop.rooms (id),
  role text NOT NULL CHECK (role IN ('view', 'comment', 'edit', 'request', 'talk')),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  disabled_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT join_links_target CHECK ((project_id IS NULL) <> (room_id IS NULL))
);
CREATE UNIQUE INDEX join_links_token ON workshop.join_links (token_hash);
CREATE UNIQUE INDEX join_links_live ON workshop.join_links (coalesce(project_id, room_id))
  WHERE disabled_at IS NULL;

-- 결과물: 작업 안의 글(블로그) · 파일 · 시안(디자인). 내용은 판에
CREATE TABLE workshop.items (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  kind text NOT NULL CHECK (kind IN ('post', 'file', 'draft')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'member', 'agent')),
  by_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX items_room ON workshop.items (room_id, created_at);

-- 판: 추가만 (원칙 2). 글은 body, 파일 · 시안은 platform.blobs의 해시
CREATE TABLE workshop.item_versions (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  item_id uuid NOT NULL REFERENCES workshop.items (id),
  n integer NOT NULL CHECK (n >= 1),
  body text CHECK (char_length(body) <= 200000),
  blob_hash text CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  mime text CHECK (char_length(mime) <= 100),
  bytes bigint NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  output_id uuid,
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'member', 'agent')),
  by_id uuid,
  engine text CHECK (char_length(engine) <= 40),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, n),
  CONSTRAINT item_versions_content CHECK ((body IS NULL) <> (blob_hash IS NULL))
);
CREATE TRIGGER item_versions_append_only BEFORE UPDATE OR DELETE ON workshop.item_versions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 댓글: 지우지 않고 끝냄만
CREATE TABLE workshop.comments (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  item_version_id uuid REFERENCES workshop.item_versions (id),
  anchor jsonb,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'member', 'agent')),
  by_id uuid,
  resolved_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_room ON workshop.comments (room_id, created_at);

-- migrate:down

DROP SCHEMA workshop CASCADE;
