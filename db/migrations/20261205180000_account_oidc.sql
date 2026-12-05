-- migrate:up

-- 작업장 W2c (docs/작업장.md 13.7): Moida가 OIDC 제공자가 된다 (Penpot이 Moida 계정으로 로그인).
-- 서명 키: RS256. 개인 키는 서버 키로 잠근 것만 (서버 키 교체에 함께 다시 잠근다). 공개 키는 JWKS로 나간다
CREATE TABLE account.oidc_keys (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  kid text NOT NULL UNIQUE,
  private_ciphertext bytea NOT NULL,
  private_nonce bytea NOT NULL,
  public_jwk jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 승인 코드: 60초 · 한 번. 원문은 돌아갈 주소로만 나가고 여기엔 해시만
CREATE TABLE account.oidc_codes (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL REFERENCES account.spaces (id),
  code_hash text NOT NULL UNIQUE,
  client_id text NOT NULL,
  subject_kind text NOT NULL CHECK (subject_kind IN ('owner', 'member')),
  subject_id uuid NOT NULL,
  redirect_uri text NOT NULL,
  nonce text,
  code_challenge text,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oidc_codes_expires ON account.oidc_codes (expires_at);

-- migrate:down
DROP TABLE account.oidc_codes;
DROP TABLE account.oidc_keys;
