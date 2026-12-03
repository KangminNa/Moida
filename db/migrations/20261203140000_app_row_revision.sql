-- migrate:up
-- 앱 표 줄의 버전 (Moida 2 S5 남은 일, docs/운영.md 8.1 "대상 버전이 바뀌었으면 다시 올린다"):
-- 공개하는 표의 줄은 revision 칸을 갖고, 내용 칸이 바뀔 때마다 1씩 오른다. 공개 승인의 대상 버전이 이 값이다.
-- 값은 이 트리거만 정한다: 넣을 때 1, 고칠 때 공개 범위 · 공개한 때 · 고친 때 말고 다른 칸이 바뀌면 +1 (회원 · 함수 · 에이전트가 적은 값은 무시)
-- 칸과 트리거는 서버가 표를 맞출 때(AppTableRepository.ensure) 붙인다
CREATE FUNCTION community.app_row_revision() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $_$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.revision := 1;
    RETURN NEW;
  END IF;
  NEW.revision := OLD.revision;
  IF (to_jsonb(NEW) - ARRAY['status', 'published_at', 'updated_at', 'revision'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'published_at', 'updated_at', 'revision']) THEN
    NEW.revision := OLD.revision + 1;
  END IF;
  RETURN NEW;
END $_$;

-- migrate:down
DROP FUNCTION IF EXISTS community.app_row_revision();
