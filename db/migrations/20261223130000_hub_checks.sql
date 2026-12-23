-- migrate:up
-- O4c 후보마다 같은 테스트 (2026-12-23, docs/허브.md 5u장).
-- 사람이 정한 테스트 명령을 그 컴퓨터의 앱이 후보의 사본마다 똑같이 돌린다. 통과인지 실패인지는 종료 코드로만 정하고 AI는 끼지 않는다

-- 폴더(원본 저장소)마다 사람이 정한 명령. 빈 글이면 돌리지 않는다
CREATE TABLE hub.check_commands (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 500),
  -- 테스트 전에 한 번 (예: pnpm install)
  prepare text NOT NULL DEFAULT '' CHECK (char_length(prepare) <= 300),
  test text NOT NULL DEFAULT '' CHECK (char_length(test) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT check_commands_key UNIQUE (space_id, hub_id, source)
);

-- 사본 하나에서 한 번 돌린 것. 같은 때 돌린 후보들은 batch_id가 같다
CREATE TABLE hub.checks (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  workspace_id uuid NOT NULL REFERENCES hub.workspaces(id),
  batch_id uuid NOT NULL,
  -- 후보가 시작한 상태(세션의 사본)에서 돌린 것: 하나라도 실패했을 때만
  baseline boolean NOT NULL DEFAULT false,
  prepare text NOT NULL DEFAULT '',
  test text NOT NULL,
  -- waiting 차례 기다림 · preparing · testing · passed 종료 코드 0 · failed · broken 돌리지 못함 · stopped 멈춤
  state text NOT NULL DEFAULT 'waiting'
    CHECK (state IN ('waiting', 'preparing', 'testing', 'passed', 'failed', 'broken', 'stopped')),
  -- 돌린 커밋 (그 뒤로 바뀌었는지 화면이 견준다)
  commit text CHECK (commit ~ '^[0-9a-f]{40,64}$'),
  exit_code integer,
  ms integer CHECK (ms >= 0),
  -- 출력의 끝 (앱이 비밀을 가린 뒤 보낸다)
  tail text NOT NULL DEFAULT '' CHECK (char_length(tail) <= 4000),
  -- 후보가 고치거나 지운 테스트 파일 수
  test_files integer NOT NULL DEFAULT 0 CHECK (test_files >= 0),
  -- 돌리지 못한 까닭이나 알려 둘 것
  error text CHECK (char_length(error) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT checks_once UNIQUE (batch_id, workspace_id)
);
CREATE INDEX checks_workspace ON hub.checks (workspace_id, id DESC);
CREATE INDEX checks_open ON hub.checks (hub_id) WHERE state IN ('waiting', 'preparing', 'testing');

-- migrate:down
DROP TABLE hub.checks;
DROP TABLE hub.check_commands;
