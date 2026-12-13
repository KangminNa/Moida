-- migrate:up
-- 로그인해서 읽기 (2026-12-12 찾기): 관리자가 찾기에서 고른 곳의 읽기만 로그인된 프로필의 그곳 쿠키를 새 창에 싣는다.
-- 서버가 작업 토큰의 읽기 허락(login:<호스트>)을 본 뒤에만 적는다. 쿠키 값은 러너 메모리에만 있다
ALTER TABLE browser_tabs.reads ADD COLUMN login_host text
  CHECK (login_host IS NULL OR login_host ~ '^[a-z0-9.-]{1,253}$');

-- migrate:down
ALTER TABLE browser_tabs.reads DROP COLUMN login_host;
