-- migrate:up
-- H3c 허브 자동 규칙: 줄 서기 · 확인 기다림 사건, 지금 기다리는 것
ALTER TABLE hub.script_events DROP CONSTRAINT script_events_kind_check;
ALTER TABLE hub.script_events ADD CONSTRAINT script_events_kind_check CHECK (kind IN ('step.start',
  'step.done', 'step.fail', 'l2.turn', 'escalate', 'reply', 'stop', 'script.end', 'queued',
  'confirm.wait', 'confirm.done'));
-- 지금 기다리는 것: { for: 'queue', ahead } · { for: 'confirm', step, what, until }. 끝나거나 다음 단계면 비운다
ALTER TABLE hub.scripts ADD COLUMN waiting jsonb;

-- migrate:down
ALTER TABLE hub.scripts DROP COLUMN waiting;
ALTER TABLE hub.script_events DROP CONSTRAINT script_events_kind_check;
ALTER TABLE hub.script_events ADD CONSTRAINT script_events_kind_check CHECK (kind IN ('step.start',
  'step.done', 'step.fail', 'l2.turn', 'escalate', 'reply', 'stop', 'script.end'));
