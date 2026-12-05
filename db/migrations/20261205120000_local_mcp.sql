-- migrate:up

-- 로컬(stdio) MCP 커넥터 (검색 S8 (a), docs/검색.md 13h): npm 패키지 하나를 내 컴퓨터 러너가 npx로 띄운다.
-- 서버 본체 · 코드 러너 칸 · 서버 러너에서는 돌리지 않는다 (칸의 일은 커넥터를 싣지 않는다).
-- 패키지는 정확한 버전만, 처음 확인한 integrity를 남겨 다르면 돌리지 않는다. 더하거나 버전을 바꾸는 것은 관리자만 (원칙 7)
-- 환경 변수의 값은 서버 키로 잠근 JSON 하나 (원칙 8, 화면 · AI에 나가지 않고 러너의 MCP 설정에만)
ALTER TABLE task.external_tools
  ADD COLUMN transport text NOT NULL DEFAULT 'http' CHECK (transport IN ('http', 'stdio')),
  ADD COLUMN package text CHECK (char_length(package) <= 214
    AND package ~ '^(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*@[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'),
  ADD COLUMN args jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(args) = 'array' AND jsonb_array_length(args) <= 20),
  ADD COLUMN env_names text[] NOT NULL DEFAULT '{}' CHECK (cardinality(env_names) <= 10),
  ADD COLUMN env bytea,
  ADD COLUMN env_nonce bytea,
  ADD COLUMN integrity text CHECK (integrity ~ '^sha(256|384|512)-[A-Za-z0-9+/=]{20,200}$'),
  ADD CONSTRAINT external_tools_env_pair CHECK ((env IS NULL) = (env_nonce IS NULL)),
  ADD CONSTRAINT external_tools_stdio_package CHECK ((transport = 'stdio') = (package IS NOT NULL)),
  ADD CONSTRAINT external_tools_stdio_auth CHECK (transport = 'http' OR (auth = 'header' AND header_name IS NULL AND secret IS NULL)),
  ADD CONSTRAINT external_tools_http_local CHECK (transport = 'stdio' OR (env IS NULL AND cardinality(env_names) = 0 AND jsonb_array_length(args) = 0 AND integrity IS NULL)),
  DROP CONSTRAINT external_tools_url_check,
  ADD CONSTRAINT external_tools_url_check CHECK (
    (transport = 'stdio' AND url = '') OR (url ~ '^https://' AND char_length(url) <= 500));

-- migrate:down

ALTER TABLE task.external_tools
  DROP CONSTRAINT external_tools_url_check,
  DROP CONSTRAINT external_tools_http_local,
  DROP CONSTRAINT external_tools_stdio_auth,
  DROP CONSTRAINT external_tools_stdio_package,
  DROP CONSTRAINT external_tools_env_pair,
  DROP COLUMN integrity,
  DROP COLUMN env_nonce,
  DROP COLUMN env,
  DROP COLUMN env_names,
  DROP COLUMN args,
  DROP COLUMN package,
  DROP COLUMN transport,
  ADD CONSTRAINT external_tools_url_check CHECK ((url ~ '^https://'::text) AND (char_length(url) <= 500));
