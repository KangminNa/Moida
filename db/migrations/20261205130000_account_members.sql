-- migrate:up

-- 작업장 W1a (docs/작업장.md 12.1, W-D11 · W-D12): 검색에 가입한 사람(search.readers)을 회원(account.members)으로 옮긴다.
-- 회원은 검색 · 구독을 쓰고, 초대받은 작업에 참여한다. 가입은 메일 코드로 끝나고 주인 승인은 작업에 참여할 때만.
-- 줄은 같은 id로 옮긴다: search의 표들(writes · uses · subscriptions · deliveries)이 가리키는 reader_id가 그대로 회원 id다.
-- 모듈 사이에 외래키를 두지 않으므로 search 쪽의 외래키를 뗀다. 옛 세 표는 기록으로 남기고 더 쓰지 않는다 (원칙 2).

CREATE TABLE account.members (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  email text CHECK (char_length(email) <= 254),
  email_key text CHECK (char_length(email_key) <= 254),
  name text CHECK (char_length(name) <= 40),
  terms_version integer NOT NULL CHECK (terms_version >= 1),
  privacy_version integer NOT NULL CHECK (privacy_version >= 1),
  left_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT members_left CHECK ((left_at IS NULL) = (email IS NOT NULL AND email_key IS NOT NULL))
);
CREATE UNIQUE INDEX members_email ON account.members (space_id, email_key) WHERE left_at IS NULL;
CREATE INDEX members_space ON account.members (space_id, created_at DESC);

-- 회원의 로그인: 토큰 원문은 쿠키에만, 여기는 sha256
CREATE TABLE account.member_sessions (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  member_id uuid NOT NULL REFERENCES account.members (id),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX member_sessions_token ON account.member_sessions (token_hash);
CREATE INDEX member_sessions_member ON account.member_sessions (member_id) WHERE ended_at IS NULL;

-- 회원 약관 · 개인정보처리방침: 판을 추가만 한다
CREATE TABLE account.terms (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('terms', 'privacy')),
  version integer NOT NULL CHECK (version >= 1),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 50000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, kind, version)
);
CREATE TRIGGER terms_append_only BEFORE UPDATE OR DELETE ON account.terms
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

INSERT INTO account.members (id, space_id, email, email_key, terms_version, privacy_version, left_at, version, created_at)
  SELECT id, space_id, email, email_key, terms_version, privacy_version, left_at, version, created_at FROM search.readers;
INSERT INTO account.member_sessions (id, member_id, token_hash, expires_at, ended_at, created_at)
  SELECT id, reader_id, token_hash, expires_at, ended_at, created_at FROM search.reader_sessions;
INSERT INTO account.terms (id, space_id, kind, version, body, created_at)
  SELECT id, space_id, kind, version, body, created_at FROM search.terms;

ALTER TABLE search.writes DROP CONSTRAINT writes_reader_id_fkey;
ALTER TABLE search.uses DROP CONSTRAINT uses_reader_id_fkey;
ALTER TABLE search.subscriptions DROP CONSTRAINT subscriptions_reader_id_fkey;
ALTER TABLE search.deliveries DROP CONSTRAINT deliveries_reader_id_fkey;

-- 옛 표는 기록으로만: 더 쓰지 않게 막는다 (지우기 · 고치기 · 넣기)
CREATE TRIGGER readers_retired BEFORE INSERT OR UPDATE OR DELETE ON search.readers
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
CREATE TRIGGER reader_sessions_retired BEFORE INSERT OR UPDATE OR DELETE ON search.reader_sessions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
COMMENT ON TABLE search.readers IS '2026-12-05 작업장 W1a에 account.members로 옮겼다 (기록으로만)';
COMMENT ON TABLE search.reader_sessions IS '2026-12-05 작업장 W1a에 account.member_sessions로 옮겼다 (기록으로만)';
COMMENT ON TABLE search.terms IS '2026-12-05 작업장 W1a에 account.terms로 옮겼다 (기록으로만)';

-- migrate:down

DROP TRIGGER readers_retired ON search.readers;
DROP TRIGGER reader_sessions_retired ON search.reader_sessions;
ALTER TABLE search.writes ADD CONSTRAINT writes_reader_id_fkey FOREIGN KEY (reader_id) REFERENCES search.readers (id);
ALTER TABLE search.uses ADD CONSTRAINT uses_reader_id_fkey FOREIGN KEY (reader_id) REFERENCES search.readers (id);
ALTER TABLE search.subscriptions ADD CONSTRAINT subscriptions_reader_id_fkey FOREIGN KEY (reader_id) REFERENCES search.readers (id);
ALTER TABLE search.deliveries ADD CONSTRAINT deliveries_reader_id_fkey FOREIGN KEY (reader_id) REFERENCES search.readers (id);
DROP TABLE account.terms;
DROP TABLE account.member_sessions;
DROP TABLE account.members;
