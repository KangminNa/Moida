-- migrate:up

-- 일감의 설계서 (docs/운영.md D29 · 13.3 P8, 2026-12-07): 핵심 설계는 Moda 에이전트가 직접 쓴다.
-- 판을 추가만 한다 (원칙 2). 관리자가 쓴 판이 마지막이면 Moda의 새 판은 설정 바꾸기 제안으로 (원칙 3)
CREATE TABLE task.work_item_specs (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  work_item_id uuid NOT NULL REFERENCES task.work_items (id),
  revision integer NOT NULL CHECK (revision >= 1),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  by text NOT NULL CHECK (by IN ('owner', 'agent')),
  -- 쓴 Moda의 작업 (값만: 작업 기록을 지워도 판은 남는다)
  task_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_item_specs_revision UNIQUE (work_item_id, revision)
);
CREATE TRIGGER work_item_specs_append_only BEFORE UPDATE OR DELETE ON task.work_item_specs
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE task.work_item_specs;
