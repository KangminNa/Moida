-- migrate:up

-- 뉴스레터(검색 · Moida 3)를 그만둔다 (2026-12-06, 기획서 결정). search 스키마의 표는 남기고(retiredSchemas, 원칙 2) 코드만 지웠다.
-- 남은 뉴스레터 프로젝트는 보관하고, 서버가 하나씩 만들던 유일 색인은 지운다 (값 newsletter는 옛 줄 때문에 CHECK에 남긴다)
UPDATE task.projects
SET archived_at = now(), updated_at = now(), version = version + 1
WHERE kind = 'newsletter' AND archived_at IS NULL;
DROP INDEX task.projects_newsletter;

-- 끝나지 않은 검색의 일(글 · 판정 · 제안 · 수집)은 맡을 러너 단계 · 도구가 없어 취소한다
UPDATE task.tasks
SET status = 'cancelled', wait_reason = NULL, wait_until = NULL, lease_until = NULL, leased_by = NULL,
    finished_at = now(), version = version + 1
WHERE kind IN ('search_write', 'search_judge', 'search_tune', 'search_collect')
  AND status IN ('queued', 'running', 'waiting');

-- migrate:down
CREATE UNIQUE INDEX projects_newsletter ON task.projects (space_id)
  WHERE kind = 'newsletter' AND archived_at IS NULL;
