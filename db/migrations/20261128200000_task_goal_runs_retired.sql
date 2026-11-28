-- migrate:up
-- 목표 실행을 없앤다 (2026-11-28 정리, 기획서 결정 기록): 대화 · 계획 · 진행 장부 · 대화 자동화가 같은 일을 한다.
-- 표(goal_runs · goal_rounds)와 지난 기록은 남긴다 (원칙 2). 도는 실행은 멈추고, 기다리던 중간 · 최종 결재는 취소해
-- 승인 목록에 처리할 수 없는 줄이 남지 않게 한다.
UPDATE task.goal_runs
   SET status = 'stopped', finished_at = now(), version = version + 1
 WHERE status IN ('running', 'waiting');

UPDATE task.approvals
   SET status = 'cancelled', decided_at = now(), version = version + 1
 WHERE status = 'pending' AND action IN ('task.goal.continue', 'task.goal.complete');

-- migrate:down
-- 되돌리지 않는다 (멈춘 실행 · 취소한 결재를 다시 열 코드가 없다)
SELECT 1;
