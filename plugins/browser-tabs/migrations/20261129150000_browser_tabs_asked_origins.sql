-- migrate:up
-- 막힌 출처 요청 (2026-11-29, 사용자 "인스타 화면 파일이 막혀 비었다"): 사이트 일의 화면이 허용 출처 밖의 파일(스크립트 · 그림)을
-- 받지 못해 비면, AI가 멈추고 러너가 이 일에서 실제로 막힌 출처만 골라 사이트에 적는다(browser_origins_needed). 관리자가
-- 결재(browser.site.origins)를 승인하면 허용 출처에 더하고 같은 작업이 이어서 돈다. 요청은 판을 올리지 않고(관리자의 편집과
-- 부딪히지 않게), origins_approval_id는 마지막으로 다룬 결재라 같은 결재 이벤트가 두 번 와도 결과가 같다
ALTER TABLE browser_tabs.sites
  ADD COLUMN asked_origins text[] NOT NULL DEFAULT '{}' CHECK (cardinality(asked_origins) <= 10),
  ADD COLUMN origins_approval_id uuid;

-- migrate:down
ALTER TABLE browser_tabs.sites
  DROP COLUMN origins_approval_id,
  DROP COLUMN asked_origins;
