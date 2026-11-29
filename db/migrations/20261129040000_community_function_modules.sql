-- migrate:up
-- 앱 함수가 부를 수 있는 모듈 (2026-11-29, docs/앱함수.md 4장): 보이는 버전의 moida.json modules에 적은 플러그인 이름.
-- 함수의 moida.module(이름)은 이 목록에 있고 켜진 플러그인만 부른다
ALTER TABLE community.app_functions ADD COLUMN modules text[] NOT NULL DEFAULT '{}';

-- migrate:down
ALTER TABLE community.app_functions DROP COLUMN modules;
