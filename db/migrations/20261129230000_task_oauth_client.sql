-- migrate:up
-- 미리 등록한 OAuth 클라이언트 · API 커넥터의 OAuth 로그인 (2026-11-29, docs/MCP.md 8 · 9장).
-- 동적 등록(RFC 7591)이 없는 로그인 서버는 관리자가 그 서비스의 개발자 화면에서 만든
-- 클라이언트(client_id · client_secret)를 커넥터 화면에 넣어야 로그인할 수 있다.
-- oauth_client_id: 관리자가 넣은 client_id (비밀이 아니라 화면에 보인다). 있으면 동적 등록 대신 이것을 쓴다
-- oauth_client_secret · oauth_client_nonce: client_secret을 서버 키로 잠근 것 (SecretBox.seal). 어느 View에도 싣지 않고
--   토큰 주소로 보낼 때만 서버 안에서 푼다. 없으면 공개 클라이언트(PKCE만)
ALTER TABLE task.external_tools
  ADD COLUMN oauth_client_id text CHECK (char_length(oauth_client_id) BETWEEN 1 AND 500),
  ADD COLUMN oauth_client_secret bytea,
  ADD COLUMN oauth_client_nonce bytea,
  ADD CONSTRAINT external_tools_client_pair CHECK ((oauth_client_secret IS NULL) = (oauth_client_nonce IS NULL)),
  ADD CONSTRAINT external_tools_client_secret_id CHECK (oauth_client_secret IS NULL OR oauth_client_id IS NOT NULL);

-- API 커넥터의 로그인 방식 (auth): header(정의서의 머리글마다 관리자가 넣은 키, 지금까지의 방식) · oauth(정의서의 auth.type oauth:
-- 서버가 연 OAuth 로그인으로 받은 접근 토큰을 부를 때 Authorization: Bearer로). 승인한 정의서가 정한다.
-- 로그인 칸은 external_tools(C1)과 같은 이름 · 같은 뜻이다 (oauth · oauth_pending · token* · oauth_error · oauth_client_*).
-- 버전 없이 적는다 (관리자의 고치기와 겨루지 않게). 일꾼(ApiConnectorRefreshJob)이 token_refresh_at에 갱신한다
ALTER TABLE task.api_connectors
  ADD COLUMN auth text NOT NULL DEFAULT 'header' CHECK (auth IN ('header', 'oauth')),
  ADD COLUMN oauth jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(oauth) = 'object'),
  ADD COLUMN oauth_pending text CHECK (char_length(oauth_pending) <= 2000),
  ADD COLUMN token bytea,
  ADD COLUMN token_nonce bytea,
  ADD COLUMN token_expires_at timestamptz,
  ADD COLUMN token_refresh_at timestamptz,
  ADD COLUMN oauth_error text CHECK (char_length(oauth_error) BETWEEN 1 AND 300),
  ADD COLUMN oauth_client_id text CHECK (char_length(oauth_client_id) BETWEEN 1 AND 500),
  ADD COLUMN oauth_client_secret bytea,
  ADD COLUMN oauth_client_nonce bytea,
  ADD CONSTRAINT api_connectors_token_pair CHECK ((token IS NULL) = (token_nonce IS NULL)),
  ADD CONSTRAINT api_connectors_token_times CHECK (
    token IS NOT NULL OR (token_expires_at IS NULL AND token_refresh_at IS NULL)
  ),
  ADD CONSTRAINT api_connectors_login_oauth CHECK (
    auth = 'oauth' OR (token IS NULL AND oauth_pending IS NULL)
  ),
  ADD CONSTRAINT api_connectors_client_pair CHECK ((oauth_client_secret IS NULL) = (oauth_client_nonce IS NULL)),
  ADD CONSTRAINT api_connectors_client_secret_id CHECK (oauth_client_secret IS NULL OR oauth_client_id IS NOT NULL);

-- migrate:down
ALTER TABLE task.api_connectors
  DROP CONSTRAINT api_connectors_client_secret_id,
  DROP CONSTRAINT api_connectors_client_pair,
  DROP CONSTRAINT api_connectors_login_oauth,
  DROP CONSTRAINT api_connectors_token_times,
  DROP CONSTRAINT api_connectors_token_pair,
  DROP COLUMN oauth_client_nonce,
  DROP COLUMN oauth_client_secret,
  DROP COLUMN oauth_client_id,
  DROP COLUMN oauth_error,
  DROP COLUMN token_refresh_at,
  DROP COLUMN token_expires_at,
  DROP COLUMN token_nonce,
  DROP COLUMN token,
  DROP COLUMN oauth_pending,
  DROP COLUMN oauth,
  DROP COLUMN auth;

ALTER TABLE task.external_tools
  DROP CONSTRAINT external_tools_client_secret_id,
  DROP CONSTRAINT external_tools_client_pair,
  DROP COLUMN oauth_client_nonce,
  DROP COLUMN oauth_client_secret,
  DROP COLUMN oauth_client_id;
