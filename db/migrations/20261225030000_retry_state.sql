-- migrate:up
-- 이벤트를 다시 시도할 때 이미 끝난 받는 쪽은 부르지 않는다 (OutboxWorker)
ALTER TABLE platform.outbox ADD COLUMN done_by text[] NOT NULL DEFAULT '{}';
-- 앞 일이 끝나지 않아 뒤로 미룬 차례의 본래 시각. 미루지 않았으면 비운다 (Schedule.postpone)
ALTER TABLE task.schedules ADD COLUMN late_from timestamptz;

-- migrate:down
ALTER TABLE task.schedules DROP COLUMN late_from;
ALTER TABLE platform.outbox DROP COLUMN done_by;
