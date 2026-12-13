-- migrate:up
-- 파일 공유 링크 (2026-12-13, 기획서 결정): 관리자가 파일의 버전 하나를 로그인 없이 볼 수 있는 링크(/share/f/<토큰>)로 기간을 정해 연다.
-- 버전은 만든 때의 것으로 고정한다: 뒤에 Moda · 비추기가 새 버전을 올려도 사람이 고른 버전만 바깥에 나간다 (원칙 7).
-- 토큰은 저장하지 않는다 (서버 키로 공유 id에 서명, platform ShareLink). 열리는 조건(끄지 않음 · 기간 안 · 파일과 위 폴더가 휴지통에 없음)은 FileShareQuery 한 곳
CREATE TABLE drive.file_shares (
    id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
    space_id uuid NOT NULL,
    file_id uuid NOT NULL REFERENCES drive.files(id),
    revision integer NOT NULL,
    expires_at timestamptz NOT NULL,
    ended_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    version integer NOT NULL DEFAULT 1,
    CONSTRAINT file_shares_revision FOREIGN KEY (file_id, revision) REFERENCES drive.file_revisions(file_id, revision),
    CONSTRAINT file_shares_period CHECK (expires_at > created_at AND expires_at <= created_at + interval '31 days')
);
CREATE INDEX file_shares_file ON drive.file_shares (file_id);
CREATE INDEX file_shares_space ON drive.file_shares (space_id, id DESC) WHERE ended_at IS NULL;

-- migrate:down
DROP TABLE drive.file_shares;
