-- migrate:up
-- 앱의 입장권으로 연 로그인에 그 기기를 적는다 (2026-12-25, docs/허브.md 5f장): 기기를 끊으면 이 로그인도 통하지 않는다.
-- 그 전에 연 로그인은 어느 기기의 것인지 몰라 비워 둔다 (설정 › 보안에서 끝낼 수 있다)
ALTER TABLE account.web_sessions
  ADD COLUMN device_id uuid REFERENCES account.devices (id) ON DELETE CASCADE;
CREATE INDEX web_sessions_device_idx ON account.web_sessions (device_id) WHERE device_id IS NOT NULL;

-- migrate:down
-- 끊은 기기로 연 로그인이 되살아나지 않게 끝낸다
UPDATE account.web_sessions w SET revoked_at = now()
FROM account.devices d
WHERE d.id = w.device_id AND d.revoked_at IS NOT NULL AND w.revoked_at IS NULL;
DROP INDEX account.web_sessions_device_idx;
ALTER TABLE account.web_sessions DROP COLUMN device_id;
