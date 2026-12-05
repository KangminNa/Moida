-- migrate:up
-- W3f-1 (docs/작업장.md 14.7): AI가 Penpot에서 그리는 사본 파일과 그 실행 기록.
-- design_files: 결과물(kind penpot)마다 사본 하나 "<이름> · AI 제안" (처음 쓸 때 만든다). 원본은 AI가 고치지 않는다 (W-D8)
-- design_runs: Penpot MCP에 보낸 코드 하나하나 (추가만). 결과는 앞 2000자만
CREATE TABLE workshop.design_files (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  item_id uuid NOT NULL UNIQUE REFERENCES workshop.items (id),
  ai_file_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workshop.design_runs (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  item_id uuid NOT NULL REFERENCES workshop.items (id),
  ai_file_id uuid NOT NULL,
  actor_kind text NOT NULL CHECK (actor_kind IN ('agent', 'member')),
  actor_id uuid,
  task_id uuid,
  review_id uuid REFERENCES workshop.reviews (id),
  code text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 20000),
  note text CHECK (char_length(note) <= 300),
  ok boolean NOT NULL,
  result text NOT NULL CHECK (char_length(result) <= 2000),
  ms integer NOT NULL CHECK (ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX design_runs_item ON workshop.design_runs (item_id, created_at DESC);
CREATE INDEX design_runs_review ON workshop.design_runs (review_id) WHERE review_id IS NOT NULL;
CREATE TRIGGER design_runs_fixed BEFORE UPDATE OR DELETE ON workshop.design_runs
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE workshop.design_runs;
DROP TABLE workshop.design_files;
