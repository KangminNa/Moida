-- migrate:up
-- 블로그 → 앱 (Moida 2 S5a, docs/운영.md 10장): 글 · 호를 앱 표로 옮기려고 표 선언에 두 옵션을 더한다.
-- history: 줄을 고치거나 지울 때마다 앞 모습을 앱 스키마의 <표>__history에 추가만 한다 (글의 판을 대신한다, 원칙 2).
-- feed: 공개하는 표의 공개한 줄을 최근 것부터 RSS로 낸다 { title, summary?, path } (칸 이름 · 앱 안의 주소, 앱마다 하나).
ALTER TABLE community.app_tables
  ADD COLUMN history boolean NOT NULL DEFAULT false,
  ADD COLUMN feed jsonb,
  ADD CONSTRAINT app_tables_feed CHECK (feed IS NULL OR (publish AND jsonb_typeof(feed) = 'object'));

-- 줄을 고치기 · 지우기 전에 앞 모습을 남긴다. 회원 쪽 역할(moida_app)은 기록 표에 권한이 없어 이 함수의 주인 권한으로 넣는다.
-- 이름은 트리거가 걸린 표에서만 온다 (서버가 선언 목록의 이름으로 건다). public은 기록 표의 id 기본값(platform.uuid_v7)이 쓰는 pgcrypto 자리
CREATE FUNCTION community.app_row_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  EXECUTE format('INSERT INTO %I.%I (row_id, change, data) VALUES ($1, $2, $3)',
    TG_TABLE_SCHEMA, TG_TABLE_NAME || '__history')
    USING OLD.id, lower(TG_OP), to_jsonb(OLD);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION community.app_row_history() FROM PUBLIC;

-- 에이전트가 app_row_save로 만든 임시 줄과 그 일 (대화의 결과 카드가 그 대화의 일이 만든 줄을 찾는다, 예전 posts.made_by_task).
-- task_id는 task 모듈의 값이라 외래키가 없다. 앱을 지우면 함께 지운다
CREATE TABLE community.app_row_tasks (
  row_id     uuid PRIMARY KEY,
  space_id   uuid NOT NULL,
  app_id     uuid NOT NULL,
  table_name text NOT NULL CHECK (table_name ~ '^[a-z][a-z0-9_]{0,39}$'),
  task_id    uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_row_tasks_task_idx ON community.app_row_tasks (task_id);
CREATE INDEX app_row_tasks_app_idx ON community.app_row_tasks (app_id);

-- migrate:down
DROP TABLE community.app_row_tasks;
DROP FUNCTION community.app_row_history();
ALTER TABLE community.app_tables DROP CONSTRAINT app_tables_feed, DROP COLUMN feed, DROP COLUMN history;
