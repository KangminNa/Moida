-- migrate:up
-- 허브 앱의 콘솔 바로 들어가기 (2026-12-18, docs/허브.md 5f장).
-- 허브 앱(허브 기기 토큰)이 60초짜리 1회용 입장권을 받고, 앱 창이 GET /api/auth/enter?ticket=…을 열면
-- 서버가 입장권을 한 번 쓰고 보통 로그인(30일)을 만든다. 원문은 앱에 한 번만 가고 여기에는 해시만 둔다
CREATE TABLE account.enter_tickets (
  ticket_hash text PRIMARY KEY,
  -- 입장권을 받은 허브 기기 (기기를 끊으면 남은 입장권도 못 쓴다)
  device_id uuid NOT NULL REFERENCES account.devices(id) ON DELETE CASCADE,
  -- 로그인할 사람 (그 기기를 승인한 관리자)
  user_id uuid NOT NULL REFERENCES account.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT enter_tickets_short CHECK (expires_at <= created_at + interval '5 minutes')
);
CREATE INDEX enter_tickets_device ON account.enter_tickets (device_id, created_at DESC);
CREATE INDEX enter_tickets_expires ON account.enter_tickets (expires_at);

-- migrate:down
DROP TABLE account.enter_tickets;
