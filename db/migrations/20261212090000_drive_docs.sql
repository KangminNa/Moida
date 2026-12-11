-- migrate:up

-- 파일 D2 (2026-12-12): 문서. 문서는 파일 종류 doc이고 버전마다 md 본문(file_revisions.body_md)을 쌓는다.
-- doc_drafts는 같이 쓰는 중인 상태(Yjs)다. 버전이 아니라 덮어쓴다: 버전은 사람이 "버전 저장"을 누를 때만 생긴다
CREATE TABLE drive.doc_drafts (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  file_id uuid NOT NULL UNIQUE REFERENCES drive.files(id),
  space_id uuid NOT NULL,
  state bytea NOT NULL CHECK (octet_length(state) <= 2097152),
  -- 화면이 문서에 적은 출발 버전 (모르면 앞의 값)
  base_revision integer NOT NULL DEFAULT 0 CHECK (base_revision >= 0),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 버전의 바꾼 것 한 줄 (문서의 "버전 저장"에 적는다, 파일 올리기는 비운다)
ALTER TABLE drive.file_revisions
  ADD COLUMN note text CHECK (char_length(note) BETWEEN 1 AND 300);

-- migrate:down

ALTER TABLE drive.file_revisions DROP COLUMN note;
DROP TABLE drive.doc_drafts;
