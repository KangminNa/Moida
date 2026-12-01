-- migrate:up
-- 블로그와 wiki를 떼어 낸다 (2026-12-01 결정, 원칙 4 다시 씀 · 원칙 2의 예외).
--   wiki는 원본 자료를 정리한 참고 자료일 뿐, 글 · 앱 데이터와 잇지 않는다. 블로그는 앱 중 하나다.
--   글 → wiki 연결(대표 · 참고)과 vault의 글 자리 · 앱 공개 여부 사본을 지운다. 연결 기록은 남기지 않는다 (사용자 결정).
DROP TABLE blog.post_wiki_refs;
DROP INDEX IF EXISTS blog.posts_by_main_wiki;
ALTER TABLE blog.posts DROP COLUMN main_wiki_id;
DROP TABLE vault.post_marks;
DROP TABLE vault.app_marks;

-- migrate:down
CREATE TABLE vault.app_marks (
  app_id       uuid PRIMARY KEY,
  space_id     uuid NOT NULL,
  public       boolean NOT NULL,
  app_version  int NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE vault.post_marks (
  post_id       uuid PRIMARY KEY,
  space_id      uuid NOT NULL,
  title         text NOT NULL,
  slug          text NOT NULL,
  status        text NOT NULL CHECK (status IN ('draft', 'published')),
  main_wiki_id  uuid REFERENCES vault.wikis(node_id) ON DELETE SET NULL,
  ref_wiki_ids  uuid[] NOT NULL DEFAULT '{}',
  post_version  int NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  app_id        uuid
);
CREATE INDEX post_marks_by_wiki ON vault.post_marks (space_id, main_wiki_id);
CREATE INDEX post_marks_refs    ON vault.post_marks USING gin (ref_wiki_ids);
ALTER TABLE blog.posts ADD COLUMN main_wiki_id uuid;
CREATE INDEX posts_by_main_wiki ON blog.posts (space_id, main_wiki_id) WHERE main_wiki_id IS NOT NULL;
CREATE TABLE blog.post_wiki_refs (
  post_id   uuid NOT NULL REFERENCES blog.posts(id) ON DELETE CASCADE,
  wiki_id   uuid NOT NULL,
  added_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, wiki_id)
);
CREATE INDEX post_wiki_refs_by_wiki ON blog.post_wiki_refs (wiki_id);
