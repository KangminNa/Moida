-- migrate:up
-- 회차 (context 계획 C1, docs/세션.md 10장): 사람 말 하나에서 다음 사람 말 앞까지. 세션의 색인은 사람 질문이다.
-- 정리본 줄처럼 원본에서 다시 만드는 사본이라 다시 파싱이 비우고 다시 채운다. 사실만 둔다:
-- 해결 · 미해결 판정과 회차 사이의 겹침은 읽을 때 계산한다 (상수를 바꿔도 다시 파싱하지 않는다)
CREATE TABLE session.turns (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES session.sessions(id) ON DELETE CASCADE,
  n integer NOT NULL CHECK (n > 0),
  seq_from integer NOT NULL CHECK (seq_from > 0),
  seq_to integer NOT NULL CHECK (seq_to >= seq_from),
  start_at timestamptz,
  end_at timestamptz,
  ask text CHECK (char_length(ask) <= 300),
  decision text CHECK (char_length(decision) <= 200),
  errors integer NOT NULL DEFAULT 0 CHECK (errors >= 0),
  ended_failed boolean NOT NULL DEFAULT false,
  interrupted boolean NOT NULL DEFAULT false,
  CONSTRAINT turns_n UNIQUE (session_id, n)
);

-- 회차에서 손댄 대상 (사이트 · 저장소 · 파일 · 명령 · PR · 앱)과 한 일. 대상의 이력(session_trail)은 (kind, key)로 찾는다
CREATE TABLE session.turn_targets (
  turn_id uuid NOT NULL REFERENCES session.turns(id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('site', 'repo', 'file', 'command', 'pr', 'app')),
  key text NOT NULL CHECK (char_length(key) <= 500),
  verb text NOT NULL CHECK (verb IN ('read', 'write', 'run', 'fetch', 'call', 'say')),
  weight integer NOT NULL CHECK (weight > 0),
  hits integer NOT NULL CHECK (hits > 0),
  failed integer NOT NULL DEFAULT 0 CHECK (failed >= 0),
  first_seq integer NOT NULL,
  PRIMARY KEY (turn_id, kind, key, verb)
);
CREATE INDEX turn_targets_key ON session.turn_targets (kind, key);
CREATE INDEX turn_targets_key_bigm ON session.turn_targets USING gin (key gin_bigm_ops);
CREATE INDEX turn_targets_session ON session.turn_targets (session_id);

-- 이미 있는 세션의 회차는 파서 판 2(PARSE_REV)의 다시 파싱이 서버 시작 때 만든다

-- migrate:down
DROP TABLE session.turn_targets;
DROP TABLE session.turns;
