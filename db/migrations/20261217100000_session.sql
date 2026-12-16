-- migrate:up
-- 세션 모으기 S1b (2026-12-16, docs/세션.md): 내 Claude Code · Codex 세션 파일을 원본 조각으로 받아 서버가 파싱한다.
-- 원본(raw_chunks)은 추가만 하고 서버 키로 암호화해 파일 저장소에 둔다 (AI는 읽지 못한다). 정리본(lines)은 원본에서
-- 다시 만들 수 있는 사본이라 파서가 바뀌면(parse_rev) 서버가 갈아 끼운다. 파일 하나가 세션 하나다
CREATE SCHEMA session;

CREATE TABLE session.sessions (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  -- 올린 기기 (account.devices의 id)
  device_id uuid NOT NULL,
  tool text NOT NULL CHECK (tool IN ('claude_code', 'codex')),
  -- 그 기기의 도구 홈에서의 상대 경로 (같은 파일 = 같은 세션)
  file_key text NOT NULL CHECK (char_length(file_key) BETWEEN 1 AND 500),
  -- 도구가 붙인 세션 id (Claude sessionId · agent-<id>, Codex id)
  source_id text,
  parent_id uuid REFERENCES session.sessions(id),
  parent_kind text CHECK (parent_kind IN ('subagent', 'fork', 'clear')),
  -- 부모를 아직 못 찾았을 때 기다리는 부모의 source_id
  parent_source_id text,
  cwd text,
  branch text,
  cli_version text,
  model text,
  title text,
  started_at timestamptz,
  last_at timestamptz,
  -- 받은 원본의 끝 = 다음 조각의 from_byte
  raw_bytes bigint NOT NULL DEFAULT 0 CHECK (raw_bytes >= 0),
  line_count integer NOT NULL DEFAULT 0 CHECK (line_count >= 0),
  -- 정리본을 만든 파서의 판과 이어 읽을 상태 (@moida/transcript의 ReaderState)
  parse_rev integer NOT NULL CHECK (parse_rev >= 0), -- 0: 아직 읽지 않음 (다시 파싱 대상)
  parse_state jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sessions_file UNIQUE (device_id, tool, file_key),
  CONSTRAINT sessions_parent CHECK ((parent_kind IS NULL) = (parent_id IS NULL AND parent_source_id IS NULL))
);
CREATE INDEX sessions_space_last ON session.sessions (space_id, last_at DESC NULLS LAST);
CREATE INDEX sessions_source ON session.sessions (space_id, tool, source_id);
CREATE INDEX sessions_parse_rev ON session.sessions (parse_rev);

-- 받은 원본 조각 (추가만). 내용은 gzip 뒤 서버 키로 잠가 platform.blobs에 둔다
CREATE TABLE session.raw_chunks (
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  from_byte bigint NOT NULL CHECK (from_byte >= 0),
  to_byte bigint NOT NULL,
  blob_hash text NOT NULL CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, from_byte),
  CONSTRAINT raw_chunks_range CHECK (to_byte > from_byte)
);
CREATE INDEX raw_chunks_blob ON session.raw_chunks (blob_hash);
CREATE TRIGGER raw_chunks_append_only BEFORE DELETE OR UPDATE ON session.raw_chunks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 정리본 줄 (원본에서 다시 만들 수 있는 사본). 비밀값은 지운 뒤에 들어간다
CREATE TABLE session.lines (
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  seq integer NOT NULL CHECK (seq > 0),
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'tool', 'summary', 'signal')),
  kind text NOT NULL CHECK (kind IN ('say', 'tool', 'summary', 'tool_error', 'denied', 'hook_block',
    'hook_note', 'interrupted', 'compact', 'files_changed', 'api_error')),
  tool_name text,
  text text NOT NULL,
  cut boolean NOT NULL DEFAULT false,
  at timestamptz,
  source_ref text NOT NULL,
  PRIMARY KEY (session_id, seq),
  CONSTRAINT lines_source UNIQUE (session_id, source_ref)
);
CREATE INDEX lines_text_bigm ON session.lines USING gin (text gin_bigm_ops);
CREATE INDEX lines_signal ON session.lines (session_id, kind) WHERE role = 'signal';

-- 파서가 모르는 줄 종류와 개수 (다음 parse_rev의 재료)
CREATE TABLE session.unknowns (
  session_id uuid NOT NULL REFERENCES session.sessions(id),
  type text NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  PRIMARY KEY (session_id, type)
);

-- 세션 파일을 올리는 기기의 권한 sessions (moida session …, S1e). 관리자가 기기 메뉴에서도 준다
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'server', 'delegate', 'news', 'inbox', 'sessions']);

-- migrate:down
UPDATE account.devices SET scopes = array_remove(scopes, 'sessions') WHERE 'sessions' = ANY(scopes);
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'server', 'delegate', 'news', 'inbox']);
DROP SCHEMA session CASCADE;
