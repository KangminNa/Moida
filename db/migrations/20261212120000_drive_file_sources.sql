-- migrate:up
-- 프로젝트 폴더 F2 (2026-12-12, docs/기획서.md 결정): 프로젝트에 묶인 결과물(task.outputs) · 작업 결과물 버전(workshop.item_versions)을
-- 그 프로젝트 폴더에 비춘다. 내용은 복사하지 않는다: 파일은 같은 platform.blobs 해시를, 글은 본문을 문서 버전으로.
-- 원본 하나 = 파일 하나. 관리자가 그 파일에 버전을 올리면 그 뒤로는 비추지 않는다(detached_at, 원칙 3). 원본과는 id로만 잇는다 (모듈 사이 외래키 없음)
CREATE TABLE drive.file_sources (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  file_id uuid NOT NULL UNIQUE REFERENCES drive.files(id),
  space_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('output', 'room_item')),
  -- task.outputs의 id · workshop.items의 id
  source_id uuid NOT NULL,
  -- 마지막으로 비춘 원본 버전 (결과물은 1)
  last_n integer NOT NULL CHECK (last_n > 0),
  detached_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT file_sources_source UNIQUE (space_id, source_kind, source_id)
);

-- 비춘 버전은 mirror: 원본 쪽에서 이미 센 바이트라 드라이브 용량에 세지 않는다
ALTER TABLE drive.file_revisions DROP CONSTRAINT file_revisions_made_by_check;
ALTER TABLE drive.file_revisions
  ADD CONSTRAINT file_revisions_made_by_check CHECK (made_by IN ('owner', 'moda', 'mirror'));

-- migrate:down
-- 비춘 버전(mirror)은 추가만인 표라 지우지 않는다: 값 목록은 넓힌 채로 두고 원본 표만 지운다
DROP TABLE drive.file_sources;
