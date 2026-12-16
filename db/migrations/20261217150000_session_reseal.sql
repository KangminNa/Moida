-- migrate:up
-- S1f (2026-12-16, docs/세션.md 4장): 서버 키를 바꾸면 원본 조각을 새 키로 다시 잠근다 (pnpm secret:rotate).
-- 다시 잠근 조각은 내용이 같아도 바이트가 달라 파일 이름(blob_hash)이 바뀐다. 그 칸 하나만 바꾸는 UPDATE를 허락하고
-- 다른 칸의 UPDATE와 DELETE는 지금처럼 막는다 (원본의 자리 · 길이는 그대로)
CREATE FUNCTION session.raw_chunks_guard() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF current_setting('cairn.allow_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.session_id = OLD.session_id AND NEW.from_byte = OLD.from_byte
     AND NEW.to_byte = OLD.to_byte AND NEW.created_at = OLD.created_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '%.% is append-only (% not allowed)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP;
END $$;

DROP TRIGGER raw_chunks_append_only ON session.raw_chunks;
CREATE TRIGGER raw_chunks_append_only BEFORE DELETE OR UPDATE ON session.raw_chunks
  FOR EACH ROW EXECUTE FUNCTION session.raw_chunks_guard();

-- migrate:down
DROP TRIGGER raw_chunks_append_only ON session.raw_chunks;
CREATE TRIGGER raw_chunks_append_only BEFORE DELETE OR UPDATE ON session.raw_chunks
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();
DROP FUNCTION session.raw_chunks_guard();
