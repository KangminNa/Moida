-- migrate:up
-- pgvector를 뺀다 (2026-12-27): 의미 검색을 하려고 넣었지만 쓰는 표가 없다. 세션은 벡터 없이 고른다 (docs/세션.md 10장).
-- CASCADE를 쓰지 않는다: vector 칸을 가진 표가 있으면 지우지 않고 멈춘다
DROP EXTENSION IF EXISTS vector;

-- migrate:down
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
