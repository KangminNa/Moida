-- migrate:up
-- 작업 공간 O2 (docs/허브.md 5n): 세션마다 그 컴퓨터의 저장소 사본(git worktree)과 브랜치 하나. 만들고 지우는 것은 Moida 앱이 정한 git 명령으로 한다.
-- 줄은 지우지 않는다: 지운 사본도 removed로 남아 어느 브랜치에서 일했는지 안다. chat_id는 task 모듈의 id를 값으로만
CREATE TABLE hub.workspaces (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  chat_id uuid NOT NULL,
  -- 원본 폴더 (사람이 파일 쓰기 권한을 준 곳)
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 500),
  -- 시작한 브랜치. 비우면 원본의 지금 커밋
  from_ref text CHECK (char_length(from_ref) BETWEEN 1 AND 200),
  branch text NOT NULL CHECK (char_length(branch) BETWEEN 1 AND 200),
  path text CHECK (char_length(path) BETWEEN 1 AND 600),
  base text CHECK (base ~ '^[0-9a-f]{40,64}$'),
  state text NOT NULL CHECK (state IN ('making', 'ready', 'failed', 'removing', 'removed')),
  error text CHECK (char_length(error) <= 500),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT workspaces_ready_path CHECK (state <> 'ready' OR (path IS NOT NULL AND base IS NOT NULL))
);
CREATE INDEX workspaces_hub ON hub.workspaces (hub_id, created_at DESC) WHERE state <> 'removed';

-- work_dir는 늘 원본이다. 사본이 준비되면 work_path에 사본 경로가 찬다: 그 전에는 일을 빌려주지 않는다
ALTER TABLE task.chats ADD COLUMN workspace_id uuid;
ALTER TABLE task.chats ADD COLUMN work_branch text;
ALTER TABLE task.chats ADD COLUMN work_path text;
ALTER TABLE task.chats ADD CONSTRAINT chats_workspace_needs_dir
  CHECK (workspace_id IS NULL OR (work_dir IS NOT NULL AND work_branch IS NOT NULL));
ALTER TABLE task.chats ADD CONSTRAINT chats_work_path_needs_workspace
  CHECK (work_path IS NULL OR (workspace_id IS NOT NULL AND char_length(work_path) BETWEEN 1 AND 600));
CREATE INDEX chats_copy_waiting ON task.chats (space_id) WHERE workspace_id IS NOT NULL AND work_path IS NULL;

-- migrate:down
DROP INDEX task.chats_copy_waiting;
ALTER TABLE task.chats DROP CONSTRAINT chats_work_path_needs_workspace;
ALTER TABLE task.chats DROP CONSTRAINT chats_workspace_needs_dir;
ALTER TABLE task.chats DROP COLUMN work_path;
ALTER TABLE task.chats DROP COLUMN work_branch;
ALTER TABLE task.chats DROP COLUMN workspace_id;
DROP TABLE hub.workspaces;
