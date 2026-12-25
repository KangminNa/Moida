-- migrate:up
-- 도구 목록을 100개에서 자르면 그 뒤의 지우는 도구를 끄지 못한다. 500개까지 모두 두고, 넘으면 확인이 실패한다 (ToolCatalog.MAX)
ALTER TABLE task.external_tools
  DROP CONSTRAINT external_tools_catalog_check,
  DROP CONSTRAINT external_tools_catalog_pending_check,
  ADD CONSTRAINT external_tools_catalog_check
    CHECK (jsonb_typeof(catalog) = 'array' AND jsonb_array_length(catalog) <= 500),
  ADD CONSTRAINT external_tools_catalog_pending_check
    CHECK (catalog_pending IS NULL
      OR (jsonb_typeof(catalog_pending) = 'array' AND jsonb_array_length(catalog_pending) <= 500));

-- migrate:down
UPDATE task.external_tools SET
  catalog = jsonb_path_query_array(catalog, '$[0 to 99]'),
  catalog_pending = jsonb_path_query_array(catalog_pending, '$[0 to 99]');
ALTER TABLE task.external_tools
  DROP CONSTRAINT external_tools_catalog_check,
  DROP CONSTRAINT external_tools_catalog_pending_check,
  ADD CONSTRAINT external_tools_catalog_check
    CHECK (jsonb_typeof(catalog) = 'array' AND jsonb_array_length(catalog) <= 100),
  ADD CONSTRAINT external_tools_catalog_pending_check
    CHECK (catalog_pending IS NULL
      OR (jsonb_typeof(catalog_pending) = 'array' AND jsonb_array_length(catalog_pending) <= 100));
