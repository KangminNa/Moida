-- migrate:up
-- O6a CI 실패 이어 고치기 (2026-12-23, docs/허브.md 5w). Moda가 고친 커밋을 그 컴퓨터의 앱이 열려 있는 PR의 브랜치로 올린다.
-- 부탁은 에이전트(worker)가 남기고 연결을 쥔 서버가 읽어 보낸다. 컴퓨터가 꺼져 있으면 open으로 기다린다
CREATE TABLE hub.pushes (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  dir text NOT NULL CHECK (char_length(dir) BETWEEN 1 AND 600),
  -- 호스트/이름. 폴더의 원격이 이 저장소일 때만 올린다
  repo text NOT NULL CHECK (char_length(repo) BETWEEN 1 AND 500),
  branch text NOT NULL CHECK (char_length(branch) BETWEEN 1 AND 255),
  -- CI가 떨어진 커밋. 그 위에 쌓인 것만 올린다
  from_sha text NOT NULL CHECK (from_sha ~ '^[0-9a-f]{40,64}$'),
  -- open 아직 · pushed 올림 · held 사람이 보고 올려야 함 · refused 올리지 않음
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'pushed', 'held', 'refused')),
  head text CHECK (head ~ '^[0-9a-f]{40,64}$'),
  reason text CHECK (char_length(reason) <= 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT pushes_once UNIQUE (space_id, request_id),
  CONSTRAINT pushes_head CHECK ((state = 'pushed') = (head IS NOT NULL))
);
CREATE INDEX pushes_open ON hub.pushes (hub_id) WHERE state = 'open';

-- migrate:down
DROP TABLE hub.pushes;
