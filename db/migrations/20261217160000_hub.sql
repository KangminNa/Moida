-- migrate:up
-- H1 허브 앱 (2026-12-17, docs/허브.md): 내 컴퓨터마다 까는 허브가 웹소켓으로 서버에 붙고,
-- Moda가 스크립트(목표 · 범위 · 단계 · 한도)를 보내면 허브의 L1 규칙 + L2(빠른 모델)가 그 안에서 실행한다.
-- 화면 · 파일 내용은 저장하지 않는다: 스크립트와 사건의 요약만 남긴다. 트리거(watches)는 H2에서
CREATE SCHEMA hub;

-- 허브 하나 = 컴퓨터 하나 = 기기 하나 (account.devices의 id를 값으로만 든다)
CREATE TABLE hub.hubs (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  device_id uuid NOT NULL UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  os text NOT NULL CHECK (os IN ('windows', 'macos', 'linux')),
  arch text NOT NULL CHECK (char_length(arch) BETWEEN 1 AND 20),
  app_version text NOT NULL CHECK (char_length(app_version) BETWEEN 1 AND 40),
  -- 허브가 가진 손 (H2 browser · H3 files · shell · H4 desktop)
  hands text[] NOT NULL DEFAULT '{}' CHECK (hands <@ ARRAY['browser', 'files', 'shell', 'desktop']),
  -- 허브의 L2(그 컴퓨터의 Claude CLI)가 로그인돼 쓸 수 있는가와 모델
  l2_ready boolean NOT NULL DEFAULT false,
  l2_model text CHECK (char_length(l2_model) <= 80),
  last_seen_at timestamptz,
  -- 멈춤: 웹(주인)이나 허브 앱(그 컴퓨터의 사람)이 켠다. 켜져 있으면 새 스크립트를 받지 않는다
  paused boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hubs_space ON hub.hubs (space_id);

-- 손마다의 권한. 주인이 웹에서만 준다. 허브 앱은 끄기(local_off_at)만 한다. 지우지 않고 거둔다(revoked_at)
CREATE TABLE hub.grants (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  hand text NOT NULL CHECK (hand IN ('browser', 'files', 'shell', 'desktop')),
  -- 손 안의 대상: 사이트(browser) · 폴더(files · shell) · 앱(desktop). 빈 글자는 그 손 전체
  target text NOT NULL DEFAULT '' CHECK (char_length(target) <= 500),
  mode text NOT NULL CHECK (mode IN ('read', 'write')),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  local_off_at timestamptz,
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX grants_live ON hub.grants (hub_id, hand, target) WHERE revoked_at IS NULL;

-- 스크립트 하나 = Moda가 허브에 맡긴 일 하나. 같은 허브에서 같은 request_id는 한 번만
CREATE TABLE hub.scripts (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 맡긴 Moda의 일 (task 모듈의 id를 값으로만)
  task_id uuid,
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 200),
  goal text NOT NULL CHECK (char_length(goal) BETWEEN 1 AND 500),
  script jsonb NOT NULL,
  -- 미리 보기: 허브가 계획만 하고 누르지 않는다 (어디를 누를지만 보여 준다)
  dry_run boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'running', 'escalated', 'done', 'failed', 'stopped')),
  -- 끝의 한 줄 요약 (화면 · 파일 내용이 아니라 허브가 적은 요약)
  result_summary text CHECK (char_length(result_summary) <= 1000),
  -- 올린 까닭 (escalated일 때): { reason, step, choices? }
  escalation jsonb,
  l2_turns integer NOT NULL DEFAULT 0 CHECK (l2_turns >= 0),
  l2_ms integer NOT NULL DEFAULT 0 CHECK (l2_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  ended_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT scripts_request UNIQUE (hub_id, request_id),
  CONSTRAINT scripts_ended CHECK ((ended_at IS NULL) = (status IN ('sent', 'running', 'escalated')))
);
CREATE INDEX scripts_hub_open ON hub.scripts (hub_id) WHERE status IN ('sent', 'running', 'escalated');
CREATE INDEX scripts_space_recent ON hub.scripts (space_id, id DESC);

-- 스크립트의 사건 (추가만, 요약만)
CREATE TABLE hub.script_events (
  script_id uuid NOT NULL REFERENCES hub.scripts(id),
  seq integer NOT NULL CHECK (seq > 0),
  kind text NOT NULL CHECK (kind IN ('step.start', 'step.done', 'step.fail', 'l2.turn',
    'escalate', 'reply', 'stop', 'script.end')),
  data jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (script_id, seq)
);
CREATE TRIGGER script_events_append_only BEFORE DELETE OR UPDATE ON hub.script_events
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 허브 앱의 기기 권한 hub (moida 허브 앱만 받는 기기 모양). 함께 두는 것은 세션 올리기뿐 (허브의 L2 세션)
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'server', 'delegate', 'news', 'inbox', 'sessions', 'hub']);
ALTER TABLE account.devices ADD CONSTRAINT devices_hub_only
  CHECK (NOT ('hub' = ANY (scopes)) OR scopes <@ ARRAY['hub', 'sessions']);

-- 허브의 L2 세션 (origin hub): 허브 기기가 올린다
ALTER TABLE session.sessions DROP CONSTRAINT sessions_origin_check;
ALTER TABLE session.sessions ADD CONSTRAINT sessions_origin_check
  CHECK (origin IN ('device', 'moda', 'hub'));

-- migrate:down
-- 허브 세션은 원본 조각이 추가만이라 지우지 못한다: 기기의 세션으로 남긴다
ALTER TABLE session.sessions DROP CONSTRAINT sessions_origin_check;
UPDATE session.sessions SET origin = 'device' WHERE origin = 'hub';
ALTER TABLE session.sessions ADD CONSTRAINT sessions_origin_check
  CHECK (origin IN ('device', 'moda'));
ALTER TABLE account.devices DROP CONSTRAINT devices_hub_only;
UPDATE account.devices SET scopes = array_remove(scopes, 'hub') WHERE 'hub' = ANY(scopes);
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'server', 'delegate', 'news', 'inbox', 'sessions']);
DROP SCHEMA hub CASCADE;
