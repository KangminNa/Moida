-- migrate:up
-- W3f-0 (docs/작업장.md 14.7): Moda 에이전트의 Penpot 계정. OIDC 주체에 agent(공간의 Moda, subject_id = 공간 id)를 더하고,
-- Penpot 설정에 Moda의 프로필 · 접근 토큰 · MCP 키(서버 키로 잠근 것)와 연결 결과를 둔다
ALTER TABLE account.oidc_codes DROP CONSTRAINT oidc_codes_subject_kind_check;
ALTER TABLE account.oidc_codes
  ADD CONSTRAINT oidc_codes_subject_kind_check CHECK (subject_kind IN ('owner', 'member', 'agent'));

ALTER TABLE workshop.penpot_settings
  ADD COLUMN moda_profile_id uuid,
  ADD COLUMN moda_token_ciphertext bytea,
  ADD COLUMN moda_token_nonce bytea,
  ADD COLUMN moda_mcp_ciphertext bytea,
  ADD COLUMN moda_mcp_nonce bytea,
  ADD COLUMN moda_checked_at timestamptz,
  ADD COLUMN moda_error text CHECK (char_length(moda_error) <= 500),
  ADD CONSTRAINT penpot_settings_moda_token
    CHECK ((moda_token_ciphertext IS NULL) = (moda_token_nonce IS NULL)),
  ADD CONSTRAINT penpot_settings_moda_mcp
    CHECK ((moda_mcp_ciphertext IS NULL) = (moda_mcp_nonce IS NULL)),
  ADD CONSTRAINT penpot_settings_moda
    CHECK ((moda_profile_id IS NULL) = (moda_token_ciphertext IS NULL));

-- migrate:down
ALTER TABLE workshop.penpot_settings
  DROP CONSTRAINT penpot_settings_moda,
  DROP CONSTRAINT penpot_settings_moda_mcp,
  DROP CONSTRAINT penpot_settings_moda_token,
  DROP COLUMN moda_error,
  DROP COLUMN moda_checked_at,
  DROP COLUMN moda_mcp_nonce,
  DROP COLUMN moda_mcp_ciphertext,
  DROP COLUMN moda_token_nonce,
  DROP COLUMN moda_token_ciphertext,
  DROP COLUMN moda_profile_id;
DELETE FROM account.oidc_codes WHERE subject_kind = 'agent';
ALTER TABLE account.oidc_codes DROP CONSTRAINT oidc_codes_subject_kind_check;
ALTER TABLE account.oidc_codes
  ADD CONSTRAINT oidc_codes_subject_kind_check CHECK (subject_kind IN ('owner', 'member'));
