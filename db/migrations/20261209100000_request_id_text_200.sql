-- migrate:up

-- request_id는 어디서나 1~200자 글자다 (2026-12-09 P1: 입력은 RequestFields.requestId, 도구 모양은 BaseTool.REQUEST_ID).
-- uuid로만 받던 스킬 제안의 칸을 글자로, 100자로 막던 표를 200자로 넓힌다. 들어 있는 값은 그대로 맞는다
ALTER TABLE task.skill_drafts ALTER COLUMN request_id TYPE text USING request_id::text;
ALTER TABLE task.skill_drafts ADD CONSTRAINT skill_drafts_request_id_check
  CHECK (char_length(request_id) BETWEEN 1 AND 200);

ALTER TABLE task.service_keys DROP CONSTRAINT service_keys_request_id_check,
  ADD CONSTRAINT service_keys_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 200);
ALTER TABLE task.service_runs DROP CONSTRAINT service_runs_request_id_check,
  ADD CONSTRAINT service_runs_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 200);
ALTER TABLE workshop.room_requests DROP CONSTRAINT room_requests_request_id_check,
  ADD CONSTRAINT room_requests_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 200);
ALTER TABLE workshop.room_keys DROP CONSTRAINT room_keys_request_id_check,
  ADD CONSTRAINT room_keys_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 200);

-- migrate:down

ALTER TABLE workshop.room_keys DROP CONSTRAINT room_keys_request_id_check,
  ADD CONSTRAINT room_keys_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 100);
ALTER TABLE workshop.room_requests DROP CONSTRAINT room_requests_request_id_check,
  ADD CONSTRAINT room_requests_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 100);
ALTER TABLE task.service_runs DROP CONSTRAINT service_runs_request_id_check,
  ADD CONSTRAINT service_runs_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 100);
ALTER TABLE task.service_keys DROP CONSTRAINT service_keys_request_id_check,
  ADD CONSTRAINT service_keys_request_id_check CHECK (char_length(request_id) BETWEEN 1 AND 100);
ALTER TABLE task.skill_drafts DROP CONSTRAINT skill_drafts_request_id_check;
ALTER TABLE task.skill_drafts ALTER COLUMN request_id TYPE uuid USING request_id::uuid;
