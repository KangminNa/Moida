-- migrate:up
-- 전체 백업을 끝낸 기록 (2026-12-25, docs/설치.md 7장). scripts/backup.sh가 끝나면 moida-admin backup done이 한 줄 적는다.
-- 추가만 한다. 백업 파일이 어디에 있는지는 적지 않는다 (서버는 그 폴더를 모른다)
CREATE TABLE platform.backups (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  finished_at timestamptz NOT NULL DEFAULT now(),
  bytes bigint NOT NULL CHECK (bytes > 0)
);
CREATE INDEX backups_finished ON platform.backups (finished_at DESC);
CREATE TRIGGER backups_append_only BEFORE UPDATE OR DELETE ON platform.backups
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE platform.backups;
