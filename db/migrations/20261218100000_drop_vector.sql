-- migrate:up
-- pgvector를 뺀다 (2026-12-18). 쓰는 표 · 칸이 없고, DB 이미지는 일반 Postgres 17 + pg_bigm이다.
-- 새로 설치한 DB에서는 기준 마이그레이션이 만든 빈 vector(db/vector-stub)를, 예전 이미지로 만든 DB에서는 진짜 pgvector 확장을 지운다
DROP EXTENSION IF EXISTS vector;

-- migrate:down
-- 되돌리면 빈 vector가 다시 생긴다 (이미지에 진짜 pgvector는 없다)
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
