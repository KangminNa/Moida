-- migrate:up

-- 작업장 W2c (docs/작업장.md 13.7): 디자인 작업 하나 = Penpot 팀 하나 (+ 프로젝트 하나). 원본은 Moida
ALTER TABLE workshop.rooms
  ADD COLUMN penpot_team_id uuid,
  ADD COLUMN penpot_project_id uuid,
  ADD CONSTRAINT rooms_penpot CHECK ((penpot_team_id IS NULL) = (penpot_project_id IS NULL));

-- 맞춘 상태: 작업 · 회원마다 한 줄 (프로젝트 참여는 작업 여럿에 걸려서 grants가 아니라 여기).
-- role은 Penpot에 반영한 역할 (null이면 팀에 없음), 초대 토큰은 서버 키로 잠근 것만
CREATE TABLE workshop.penpot_members (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES workshop.rooms (id),
  member_id uuid NOT NULL,
  role text CHECK (role IN ('viewer', 'editor')),
  joined boolean NOT NULL DEFAULT false,
  invite_ciphertext bytea,
  invite_nonce bytea,
  error text CHECK (char_length(error) <= 500),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, member_id),
  CONSTRAINT penpot_members_invite CHECK ((invite_ciphertext IS NULL) = (invite_nonce IS NULL))
);

-- 설정: 공간마다 한 줄. 관리자가 Penpot에 OIDC로 들어가 만든 접근 토큰 (서버 키로 잠근 것만).
-- Penpot 주소는 MOIDA_PENPOT_URL (compose와 같은 값), OIDC 비밀은 서버 키에서 만든다
CREATE TABLE workshop.penpot_settings (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL UNIQUE,
  token_ciphertext bytea,
  token_nonce bytea,
  profile_email text,
  checked_at timestamptz,
  error text CHECK (char_length(error) <= 500),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT penpot_settings_token CHECK ((token_ciphertext IS NULL) = (token_nonce IS NULL))
);

-- migrate:down
DROP TABLE workshop.penpot_settings;
DROP TABLE workshop.penpot_members;
ALTER TABLE workshop.rooms DROP CONSTRAINT rooms_penpot, DROP COLUMN penpot_project_id, DROP COLUMN penpot_team_id;
