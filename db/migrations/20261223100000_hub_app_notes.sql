-- migrate:up
-- V3b 앱별 사용법 (2026-12-22, docs/허브.md 5r장).
-- 사용법 = 앱 하나(OS마다) 또는 사이트 하나를 다룰 때 알아 두면 덜 헤매는 글 12줄까지. 화면을 보며 일하는 모델이 참고로 읽는다.
-- 앱이 일 하나를 끝내면 친 글과 받는 사람을 뺀 자취를 보내고, 서버가 한 줄로 쌓는다. 서버 러너의 빠른 모델이 하나씩 꺼내
-- 새로 안 것만 새 판으로 남긴다. 판은 추가만 하고, 사람이 고친 판(pinned)은 옮기지 않는다 (원칙 2 · 3)
CREATE TABLE hub.app_notes (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  -- 앱의 사용법은 OS마다, 사이트의 사용법은 OS와 상관없이 하나 (비운다)
  os text NOT NULL CHECK (os IN ('windows', 'macos', 'linux', '')),
  -- 실행 파일 이름 (소문자). 사이트면 비운다
  app text NOT NULL DEFAULT '' CHECK (char_length(app) <= 100),
  -- 호스트 이름 (소문자). 앱이면 비운다
  site text NOT NULL DEFAULT '' CHECK (char_length(site) <= 253),
  -- 지금 쓰는 판 (app_note_revisions.revision)
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  -- 사람이 끈 사용법: 컴퓨터에 보내지 않고 큐도 고치지 않는다
  disabled boolean NOT NULL DEFAULT false,
  -- 사람이 고치거나 고른 판: 큐는 새 판을 쌓기만 한다
  pinned boolean NOT NULL DEFAULT false,
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  fails integer NOT NULL DEFAULT 0 CHECK (fails >= 0),
  -- 지금 판으로 한 최근 다섯 번 (o 성공 · x 실패). x가 셋 이상이면 새 판이 나올 때까지 보내지 않는다
  recent text NOT NULL DEFAULT '' CHECK (recent ~ '^[ox]{0,5}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT app_notes_place CHECK ((app = '') <> (site = '') AND (os = '') = (app = '')),
  CONSTRAINT app_notes_key UNIQUE (space_id, os, app, site)
);

-- 사용법의 판 (추가만)
CREATE TABLE hub.app_note_revisions (
  note_id uuid NOT NULL REFERENCES hub.app_notes(id),
  revision integer NOT NULL CHECK (revision > 0),
  lines text[] NOT NULL CHECK (cardinality(lines) BETWEEN 1 AND 12),
  by text NOT NULL CHECK (by IN ('moda', 'human')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (note_id, revision)
);
CREATE TRIGGER app_note_revisions_append_only BEFORE DELETE OR UPDATE ON hub.app_note_revisions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 끝난 일 하나에 한 줄 (두 번 와도 한 줄), 지우지 않는다. 앞의 셋만 큐에 서고 뒤의 둘은 세기만 한다
--   recovered: 막혔다가 해냄 · broken: 사용법을 보고도 자꾸 실패함 · new: 사용법 없이 해냄
--   used: 해냄 · failed: 못 해냄
CREATE TABLE hub.app_note_queue (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 앱 안에서 맡긴 일은 서버의 기록보다 먼저 올 수 있어 외래키를 두지 않는다
  script_id uuid NOT NULL UNIQUE,
  os text NOT NULL CHECK (os IN ('windows', 'macos', 'linux', '')),
  app text NOT NULL DEFAULT '' CHECK (char_length(app) <= 100),
  site text NOT NULL DEFAULT '' CHECK (char_length(site) <= 253),
  kind text NOT NULL CHECK (kind IN ('recovered', 'broken', 'new', 'used', 'failed')),
  -- 그 일이 보고 한 사용법의 판 (없이 했으면 비운다) · 화면을 본 횟수 · 걸린 시간
  note_revision integer CHECK (note_revision > 0),
  turns integer NOT NULL CHECK (turns >= 0),
  ms integer NOT NULL CHECK (ms >= 0),
  -- [{ say, acts: [{ kind, key?, on?, failed? }] }] (친 글과 받는 사람은 앱이 이미 뺐다)
  trail jsonb NOT NULL DEFAULT '[]',
  state text NOT NULL CHECK (state IN ('queued', 'working', 'done', 'skipped')),
  taken_at timestamptz,
  result_revision integer,
  result_note text NOT NULL DEFAULT '' CHECK (char_length(result_note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT app_note_queue_place CHECK ((app = '') <> (site = '') AND (os = '') = (app = '')),
  CONSTRAINT app_note_queue_settled CHECK ((settled_at IS NULL) = (state IN ('queued', 'working')))
);
CREATE INDEX app_note_queue_open ON hub.app_note_queue (space_id, id) WHERE state IN ('queued', 'working');
CREATE INDEX app_note_queue_place_at ON hub.app_note_queue (space_id, os, app, site, created_at);
CREATE TRIGGER app_note_queue_keep BEFORE DELETE ON hub.app_note_queue
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE hub.app_note_queue;
DROP TABLE hub.app_note_revisions;
DROP TABLE hub.app_notes;
