-- migrate:up
-- 앱 함수 (docs/앱함수.md, 원칙 11): 앱의 서버 코드는 함수 칸에서 호출마다 프로세스 하나로 돈다. 서버는 무엇을 언제 부를지만 안다.

-- 앱마다 지금 보이는 버전의 함수 묶음 (blog.app_code.shown으로 맞춘다, 앱 데이터의 app_tables와 같은 방식).
-- functions: 이름 → { call, schedule, on, webhook, file }, code: functions/ 아래 파일 이름 → 내용 해시 (함수 칸이 받아 간다)
-- due: 스케줄 함수 이름 → 다음에 부를 때 (ISO), next_due_at: 그 가운데 가장 이른 때 (스케줄 일꾼이 찾는다)
CREATE TABLE community.app_functions (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id    uuid NOT NULL,
  app_id      uuid NOT NULL UNIQUE,
  applied_seq integer NOT NULL,
  functions   jsonb NOT NULL DEFAULT '{}',
  outbound    text[] NOT NULL DEFAULT '{}',
  secrets     text[] NOT NULL DEFAULT '{}',
  code        jsonb NOT NULL DEFAULT '{}',
  due         jsonb NOT NULL DEFAULT '{}',
  next_due_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     integer NOT NULL DEFAULT 1
);
CREATE INDEX app_functions_due ON community.app_functions (next_due_at) WHERE next_due_at IS NOT NULL;

-- 앱 함수의 비밀값 (관리자가 콘솔에서 넣는다, moida.json의 secrets에 적은 이름만). 서버 키로 잠근 값만 두고 어느 View에도 싣지 않는다
CREATE TABLE community.app_secrets (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id    uuid NOT NULL,
  app_id      uuid NOT NULL,
  name        text NOT NULL CHECK (name ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  ciphertext  bytea NOT NULL,
  nonce       bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     integer NOT NULL DEFAULT 1,
  UNIQUE (app_id, name)
);

-- 호출 기록 (추가만, 고치지 않는다). 보관 기간(30일)이 지난 줄은 스케줄 일꾼이 지운다: 운영 기록이라 원칙 2의 "들어온 정보"가 아니다.
-- 입력 · 결과 값 · 비밀값은 남기지 않는다. 로그는 함수가 찍은 앞 4KB(함수 칸이 비밀값을 가린 것), 오류는 1000자까지
CREATE TABLE community.app_function_calls (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id    uuid NOT NULL,
  app_id      uuid NOT NULL,
  fn          text NOT NULL CHECK (fn ~ '^[a-z][a-z0-9_]{0,39}$'),
  trigger     text NOT NULL CHECK (trigger IN ('call', 'schedule', 'event', 'webhook', 'admin')),
  seq         integer NOT NULL,
  result      text NOT NULL CHECK (result IN ('ok', 'error', 'timeout', 'oom', 'refused')),
  started_at  timestamptz NOT NULL,
  ms          integer NOT NULL CHECK (ms >= 0),
  log         text NOT NULL DEFAULT '' CHECK (octet_length(log) <= 8192),
  error       text CHECK (char_length(error) <= 1000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_function_calls_app ON community.app_function_calls (app_id, started_at DESC);
CREATE INDEX app_function_calls_old ON community.app_function_calls (started_at);
CREATE TRIGGER app_function_calls_append_only
  BEFORE UPDATE ON community.app_function_calls
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE community.app_function_calls;
DROP TABLE community.app_secrets;
DROP TABLE community.app_functions;
