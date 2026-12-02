-- migrate:up
-- 출처 장부 (Moida 2 찾기 F2, 2026-12-02): 에이전트가 일하며 쓴 검색어와 읽은 페이지 (추가만).
-- read_url · 기능 패키지(web-search의 검색어, browser-tabs의 browser_read)가 남기고, 결과의 출처 검사가
-- "주장의 출처가 이 일(과 그 아래)에서 읽은 주소인가"를 이 표로 본다. 본문은 남기지 않는다 (주소 · 제목 · 등급만)
CREATE TABLE task.sources (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id    uuid NOT NULL,
  task_id     uuid NOT NULL REFERENCES task.tasks(id),
  kind        text NOT NULL CHECK (kind IN ('query', 'page')),
  via         text NOT NULL CHECK (via ~ '^(read_url|plugin:[a-z0-9-]{1,40})$'),
  url         text CHECK (char_length(url) BETWEEN 1 AND 2000),       -- 읽은 페이지 (리다이렉트 뒤 주소)
  asked       text CHECK (char_length(asked) BETWEEN 1 AND 2000),     -- 에이전트가 준 주소 (리다이렉트로 바뀌었을 때만)
  title       text CHECK (char_length(title) <= 300),
  query       text CHECK (char_length(query) BETWEEN 1 AND 200),
  tier        text CHECK (tier IN ('official', 'primary', 'press', 'community', 'unknown')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sources_page CHECK ((kind = 'page') = (url IS NOT NULL AND tier IS NOT NULL)),
  CONSTRAINT sources_query CHECK ((kind = 'query') = (query IS NOT NULL))
);
CREATE INDEX sources_task_idx ON task.sources (task_id, kind);
CREATE TRIGGER sources_append_only
  BEFORE UPDATE OR DELETE ON task.sources
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- migrate:down
DROP TABLE task.sources;
