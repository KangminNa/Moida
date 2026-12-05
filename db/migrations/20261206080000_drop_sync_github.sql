-- migrate:up

-- GitHub 동기화 플러그인(sync-github)을 지웠다 (2026-12-06 사용자 결정). 남은 켜짐 · 설정 줄을 지운다:
-- 설정에는 암호화한 GitHub 토큰이 있어 쓰지 않는 비밀을 DB에 두지 않는다. plugin_settings는 ON DELETE CASCADE로 함께 지워진다.
-- 백업은 GET /api/archive.zip, 복원은 pnpm run restore로 그대로 한다
DELETE FROM platform.plugins WHERE name = 'sync-github';

-- migrate:down
-- 지운 설정은 되살리지 않는다 (플러그인 코드도 없다)
SELECT 1;
