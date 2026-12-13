-- migrate:up
-- 찾기 이어 묻기 · 로그인 · 프로젝트 (2026-12-12): 찾기는 앞 찾기에 이어 붙어 한 줄(이어 묻는 줄)이 된다.
-- follows_id: 앞 찾기 (한 줄로만 이어서 앞 찾기 하나에 뒤 찾기는 하나)
-- logins: 관리자가 "로그인했어요 · 이어서 찾기"로 고른 곳(호스트). 이 찾기의 읽기만 그곳의 로그인 쿠키를 싣는다
-- project_id: 프로젝트로 정리한 줄의 프로젝트. 줄의 모든 찾기에 같은 값을 적고, 이어 묻는 찾기가 물려받는다
ALTER TABLE task.web_finds
  ADD COLUMN follows_id uuid REFERENCES task.web_finds(id),
  ADD COLUMN logins jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(logins) = 'array'),
  ADD COLUMN project_id uuid REFERENCES task.projects(id);
-- 뒤 찾기는 하나 (두 번 눌러 갈라지지 않게) · 결과 화면이 앞 회차를 거슬러 읽는다
CREATE UNIQUE INDEX web_finds_follows ON task.web_finds (follows_id) WHERE follows_id IS NOT NULL;

-- migrate:down
DROP INDEX task.web_finds_follows;
ALTER TABLE task.web_finds DROP COLUMN project_id, DROP COLUMN logins, DROP COLUMN follows_id;
