-- migrate:up
-- 같이 하기 (2026-11-30): 사이트 일이 막혔거나 사람이 골라야 할 때 일꾼이 help({ reason, ask })로 멈추면, 러너(AI 없음)가
-- 그 탭을 남기고 여기에 한 줄을 적은 뒤 같이 하기 결재(browser.site.help, 대상 browser_site)를 올린다.
-- 관리자가 대화 카드의 화면(그 탭)에서 직접 하거나 말을 남기고 "이어서 하기"(수정 요청)면 같은 작업이 그 탭에서 이어서 돌고,
-- "내가 마칠게요"(승인)면 작업이 끝난다. 30분 동안 답이 없으면 결재가 거절되어 작업이 멈춘다 (코어의 기한).
--   waiting: 기다림 · continued: 이어서 하기 · finished: 내가 마칠게요 · closed: 거절 · 취소 · 기한 지남
CREATE TABLE browser_tabs.helps (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  task_id uuid NOT NULL,
  site_id uuid NOT NULL REFERENCES browser_tabs.sites (id) ON DELETE CASCADE,
  page_url text NOT NULL CHECK (char_length(page_url) BETWEEN 1 AND 2000),
  -- 그 탭의 CDP target id (이어서 도는 실행이 그 탭을 다시 쓴다). 모르면 빈 글
  tab_id text NOT NULL DEFAULT '' CHECK (char_length(tab_id) <= 100),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  ask text CHECK (ask IS NULL OR char_length(ask) BETWEEN 1 AND 300),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'continued', 'finished', 'closed')),
  approval_id uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1)
);
CREATE INDEX helps_task_idx ON browser_tabs.helps (task_id, id);

-- 같이 하기의 멈춘 화면도 작업의 화면으로 남긴다
ALTER TABLE browser_tabs.shots DROP CONSTRAINT shots_kind_check;
ALTER TABLE browser_tabs.shots
  ADD CONSTRAINT shots_kind_check CHECK (kind IN ('step', 'login', 'before', 'after', 'changed', 'help'));

-- migrate:down
DELETE FROM browser_tabs.shots WHERE kind = 'help';
ALTER TABLE browser_tabs.shots DROP CONSTRAINT shots_kind_check;
ALTER TABLE browser_tabs.shots
  ADD CONSTRAINT shots_kind_check CHECK (kind IN ('step', 'login', 'before', 'after', 'changed'));
DROP TABLE browser_tabs.helps;
