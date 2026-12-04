-- migrate:up

-- 앱 표의 파일 칸 (docs/운영.md 12장 S5 남은 일, 칸 종류 file: 글 사진). 앱이 받은 그림 파일 하나 = 한 줄.
-- 파일은 platform BlobStore에 있고 여기는 해시 · 형식 · 크기만. 표의 file 칸은 이 앱의 줄이 있는 해시만 가리킬 수 있다
-- (다른 앱 · 결과물의 파일을 공개 주소로 내보내지 못하게). 형식은 파일 앞부분으로 알아본 그림만.
-- 올린 쪽: 관리자(owner) · 회원(member, 앱 도메인) · 에이전트(agent, 결과물에서) · 복원(restore).
-- 지운 앱의 줄은 AppDataService.dropApp이 함께 지운다. 줄이 있는 파일은 platform이 지우지 않는다 (BlobStore.registerUse)
CREATE TABLE community.app_files (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  app_id uuid NOT NULL,
  blob_hash text NOT NULL CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  mime text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  size integer NOT NULL CHECK (size BETWEEN 1 AND 5242880),
  by_kind text NOT NULL CHECK (by_kind IN ('owner', 'member', 'agent', 'restore')),
  member_id uuid REFERENCES community.members (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_files_member CHECK ((by_kind = 'member') = (member_id IS NOT NULL))
);
-- 같은 앱에 같은 내용은 한 줄 (다시 올리면 있던 줄)
CREATE UNIQUE INDEX app_files_app_hash ON community.app_files (app_id, blob_hash);
-- 회원 하나가 올린 수 (한도)
CREATE INDEX app_files_member ON community.app_files (member_id) WHERE member_id IS NOT NULL;

-- migrate:down

DROP TABLE community.app_files;
