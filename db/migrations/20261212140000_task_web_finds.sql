-- migrate:up
-- 찾기 (2026-12-12): 첫 화면의 검색창에서 Enter면 리서처 에이전트가 서버 브라우저로 구글 · 네이버 · 유튜브 같은
-- 검색 결과와 원본 페이지를 읽고, 조건에 맞는 것만 카드로 추려 돌려준다 (일 종류 web_find, MCP web_find_result).
-- 상태는 일(task.tasks의 요청 id 'web-find:<찾기>')에서 읽고, 여기에는 물음과 에이전트가 낸 결과만 둔다
CREATE TABLE task.web_finds (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  q text NOT NULL CHECK (char_length(q) BETWEEN 1 AND 200),
  -- 관리자가 고른 조건 (글자 목록). 비우면 에이전트가 물음에서 나눈다
  conditions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(conditions) = 'array'),
  -- 에이전트가 낸 결과 { conditions, summary, cards, dropped, sources, relax }. 끝나기 전에도 여러 번 덮는다
  result jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  -- 에이전트가 다 찾았다고 한 때. 그 뒤로 결과는 바뀌지 않는다
  done_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX web_finds_space ON task.web_finds (space_id, id DESC);

-- migrate:down
DROP TABLE task.web_finds;
