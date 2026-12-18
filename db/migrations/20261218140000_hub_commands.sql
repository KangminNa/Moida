-- migrate:up
-- T8 명령 책과 피드백 큐 (2026-12-18, docs/허브.md 5e장).
-- 명령 = 이름 붙은 스크립트 틀 하나. Moda가 hub_command_run {name, args}로 부르면 서버가 틀을 펼쳐 보통 스크립트로 허브에 맡긴다.
-- 명령은 도구일 뿐이다: 결과물을 만드는 일은 Moda가 먼저 계획을 세우고 명령 여럿을 이어 부른다.
-- 스크립트가 끝나면 서버가 피드백 한 줄을 큐에 넣고(실패 · 실패 뒤 성공 · 명령 없이 성공), 서버 러너의 Moda가 하나씩 꺼내
-- 새 명령 · 새 판을 만들거나 건너뛴다. 판은 추가만 하고, 사람이 고른 판 · 끈 명령은 덮지 않는다 (원칙 2 · 3)
CREATE TABLE hub.commands (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{1,39}$'),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 200),
  -- [{ name, summary, required }] (틀의 {이름} 자리)
  params jsonb NOT NULL DEFAULT '[]',
  hands text[] NOT NULL CHECK (hands <@ ARRAY['browser', 'files', 'shell', 'desktop']),
  CONSTRAINT commands_hands CHECK (cardinality(hands) > 0),
  -- 비면 모든 OS
  systems text[] NOT NULL DEFAULT '{}' CHECK (systems <@ ARRAY['windows', 'macos', 'linux']),
  -- 지금 쓰는 판 (command_revisions.revision)
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  -- 사람이 끈 명령: 큐도 Moda도 다시 켜지 않는다
  disabled boolean NOT NULL DEFAULT false,
  -- 사람이 판을 골랐다: 큐는 새 판을 쌓기만 하고 지금 판을 옮기지 않는다
  pinned boolean NOT NULL DEFAULT false,
  created_by text NOT NULL CHECK (created_by IN ('seed', 'moda', 'human')),
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  fails integer NOT NULL DEFAULT 0 CHECK (fails >= 0),
  -- 지금 판의 최근 다섯 번 (o 성공 · x 실패, 오래된 것부터). x가 셋 이상이면 빠른 고르기에서 빠진다
  recent text NOT NULL DEFAULT '' CHECK (recent ~ '^[ox]{0,5}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT commands_name UNIQUE (space_id, name)
);

-- 명령의 판 (추가만). template = { scope, steps, success?, limits? } (hub_run의 script에서 goal을 뺀 것, 글자 칸에 {이름} 자리)
CREATE TABLE hub.command_revisions (
  command_id uuid NOT NULL REFERENCES hub.commands(id),
  revision integer NOT NULL CHECK (revision > 0),
  template jsonb NOT NULL,
  -- 이 판의 근거: 끝까지 해낸(done) 스크립트. 첫 책은 비운다
  from_script_id uuid REFERENCES hub.scripts(id),
  by text NOT NULL CHECK (by IN ('seed', 'moda', 'human')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (command_id, revision)
);
CREATE TRIGGER command_revisions_append_only BEFORE DELETE OR UPDATE ON hub.command_revisions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 스크립트가 어느 명령 · 판을 펼친 것인지 (hub_command_run). Moda가 손으로 쓴 스크립트는 비운다.
-- 첫 책의 명령은 쓰이기 전까지 줄이 없어(코드의 command-seed.json) 이름으로 잇는다
ALTER TABLE hub.scripts ADD COLUMN command_name text CHECK (command_name ~ '^[a-z][a-z0-9_]{1,39}$');
ALTER TABLE hub.scripts ADD COLUMN command_revision integer CHECK (command_revision > 0);
ALTER TABLE hub.scripts ADD CONSTRAINT scripts_command CHECK ((command_name IS NULL) = (command_revision IS NULL));

-- 피드백 큐. 끝난 스크립트 하나에 한 줄(두 번 와도 한 줄), 지우지 않는다
--   used: 명령으로 돈 스크립트가 해냄. 서버가 셈만 하고 바로 done (큐에 서지 않는다)
--   failed: 명령으로 돈 스크립트가 실패 · recovered: 같은 일에서 명령이 실패한 뒤 Moda가 다른 길로 해냄
--   new_success: 명령 없이 해낸 스크립트 (새 명령이 될 수 있다)
CREATE TABLE hub.command_feedback (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  script_id uuid NOT NULL UNIQUE REFERENCES hub.scripts(id),
  kind text NOT NULL CHECK (kind IN ('used', 'failed', 'recovered', 'new_success')),
  -- failed · recovered: 그 명령과 판
  command_id uuid REFERENCES hub.commands(id),
  command_revision integer,
  state text NOT NULL CHECK (state IN ('queued', 'working', 'done', 'skipped')),
  taken_at timestamptz,
  -- 처리 결과: 만든 명령의 판, 또는 건너뛴 까닭
  result_command_id uuid REFERENCES hub.commands(id),
  result_revision integer,
  result_note text NOT NULL DEFAULT '' CHECK (char_length(result_note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT command_feedback_command CHECK ((kind = 'new_success') = (command_id IS NULL)),
  CONSTRAINT command_feedback_settled CHECK ((settled_at IS NULL) = (state IN ('queued', 'working')))
);
CREATE INDEX command_feedback_queue ON hub.command_feedback (space_id, id) WHERE state IN ('queued', 'working');
CREATE TRIGGER command_feedback_keep BEFORE DELETE ON hub.command_feedback
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE hub.command_feedback;
ALTER TABLE hub.scripts DROP CONSTRAINT scripts_command;
ALTER TABLE hub.scripts DROP COLUMN command_revision;
ALTER TABLE hub.scripts DROP COLUMN command_name;
DROP TABLE hub.command_revisions;
DROP TABLE hub.commands;
