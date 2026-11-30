-- migrate:up
-- 닫힌 클릭의 승인 카드 거두기 (2026-11-30, 기획서 결정 기록): 작업이 끝나면 browser-tabs가 그 작업의 클릭을 닫았지만
-- 그 클릭의 결재는 기다리는 채로 남아, 나중에 승인하면 "승인한 클릭이 아니에요"가 떴다. 이제는 패키지가 닫을 때 함께 거둔다
-- (플러그인 API 0.21 work.withdrawApprovals). 이미 남은 것은 여기서 한 번 거둔다: 작업이 끝난(완료 · 실패 · 취소)
-- 클릭 · 누르기 계획의 기다리는 결재만 (끝난 작업의 클릭은 패키지가 이미 닫았다).
UPDATE task.approvals a
   SET status = 'cancelled', decided_at = now(), version = a.version + 1
  FROM task.tasks t
 WHERE a.status = 'pending'
   AND a.action = 'browser.site.publish'
   AND a.target_kind IN ('browser_click', 'browser_click_plan')
   AND t.id = a.task_id
   AND t.status IN ('done', 'failed', 'cancelled');

-- migrate:down
-- 되돌리지 않는다 (취소한 결재가 가리키던 클릭은 이미 닫혔다)
SELECT 1;
