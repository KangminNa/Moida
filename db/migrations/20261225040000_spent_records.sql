-- migrate:up
-- 처리한 지 30일이 지난 이벤트를 찾아 지울 때 (SpentRecordService)
CREATE INDEX outbox_processed_idx ON platform.outbox (processed_at) WHERE processed_at IS NOT NULL;

-- migrate:down
DROP INDEX platform.outbox_processed_idx;
