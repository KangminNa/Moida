-- migrate:up

-- Moida 3 S7 기억 (docs/검색.md 13g): 일할수록 쌓이는 기억.
-- ① 대화로 맡긴 일이 끝나면(작업 세션의 요청이 완료) 세션 정리를 꺼 두어도 그 작업 세션을 wiki로 정리한다 (work_tidy, 기본 켬)
ALTER TABLE vault.tidy_settings ADD COLUMN work_tidy boolean NOT NULL DEFAULT true;

-- ② AI 참고: 에이전트가 작업 토큰으로 wiki를 읽으면 작업 하나에 한 번 적는다. wiki 점수가 쓰임으로 센다 (추가만)
CREATE TABLE vault.wiki_reads (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  wiki_id uuid NOT NULL REFERENCES vault.wikis (node_id),
  task_id uuid NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wiki_id, task_id)
);
-- 점수 계산이 공간의 읽기를 모은다
CREATE INDEX wiki_reads_space ON vault.wiki_reads (space_id, wiki_id);
CREATE TRIGGER wiki_reads_append_only BEFORE UPDATE OR DELETE ON vault.wiki_reads
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down

DROP TABLE vault.wiki_reads;
ALTER TABLE vault.tidy_settings DROP COLUMN work_tidy;
