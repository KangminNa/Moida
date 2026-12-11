-- migrate:up
-- 파일 D1 (2026-12-11, docs/기획서.md 결정): 관리자의 폴더 · 파일. 원본은 Moida(Postgres + 파일 저장소)이고 바깥 드라이브는 가져오기 · 내보내기만.
-- 파일은 버전을 쌓는다 (원칙 2: 새로 올리면 file_revisions 한 줄). 휴지통은 표시(deleted_at)만 하고 영구 삭제는 없다.
-- 폴더를 휴지통으로 보내면 그 안은 함께 숨는다 (안의 줄은 그대로). 프로젝트와는 id로만 잇는다 (모듈 사이 외래키 없음)
CREATE SCHEMA drive;

CREATE TABLE drive.folders (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 200),
  -- null = 맨 위
  parent_id uuid REFERENCES drive.folders(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120 AND name !~ '[/\\]'),
  -- 프로젝트의 폴더 (task.projects의 id, 프로젝트마다 하나)
  project_id uuid,
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT folders_request UNIQUE (space_id, request_id),
  CONSTRAINT folders_not_self CHECK (parent_id IS DISTINCT FROM id)
);
-- 같은 폴더 안의 살아 있는 이름은 하나 (대소문자 무시). 서버가 먼저 409로 막고, 이 색인은 마지막 둑이다
CREATE UNIQUE INDEX folders_alive_name ON drive.folders
  (space_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))
  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX folders_alive_project ON drive.folders (space_id, project_id)
  WHERE deleted_at IS NULL AND project_id IS NOT NULL;
CREATE INDEX folders_parent ON drive.folders (parent_id);

CREATE TABLE drive.files (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 200),
  -- null = 맨 위
  folder_id uuid REFERENCES drive.folders(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120 AND name !~ '[/\\]'),
  -- blob = 올린 파일, doc = Moida 안에서 쓰는 문서 (D2)
  kind text NOT NULL CHECK (kind IN ('blob', 'doc')),
  mime text NOT NULL CHECK (char_length(mime) BETWEEN 1 AND 200),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  -- 마지막 버전의 파일 (platform.blobs의 hash). doc이면 null
  blob_hash text CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT files_request UNIQUE (space_id, request_id),
  CONSTRAINT files_blob CHECK ((kind = 'blob') = (blob_hash IS NOT NULL))
);
CREATE UNIQUE INDEX files_alive_name ON drive.files
  (space_id, coalesce(folder_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))
  WHERE deleted_at IS NULL;
CREATE INDEX files_folder ON drive.files (folder_id);

-- 파일의 버전 (추가만). 올린 파일은 blob_hash, 문서는 body_md
CREATE TABLE drive.file_revisions (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  file_id uuid NOT NULL REFERENCES drive.files(id),
  revision integer NOT NULL CHECK (revision > 0),
  name text NOT NULL,
  mime text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  blob_hash text CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  body_md text,
  made_by text NOT NULL CHECK (made_by IN ('owner', 'moda')),
  -- Moda가 만든 버전이면 그 일 (task.tasks의 id)
  made_by_task uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT file_revisions_number UNIQUE (file_id, revision),
  CONSTRAINT file_revisions_body CHECK ((blob_hash IS NULL) <> (body_md IS NULL)),
  CONSTRAINT file_revisions_made_by_task CHECK ((made_by = 'moda') = (made_by_task IS NOT NULL))
);
CREATE INDEX file_revisions_blob ON drive.file_revisions (blob_hash) WHERE blob_hash IS NOT NULL;
CREATE TRIGGER file_revisions_append_only BEFORE DELETE OR UPDATE ON drive.file_revisions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE drive.file_revisions;
DROP TABLE drive.files;
DROP TABLE drive.folders;
DROP SCHEMA drive;
