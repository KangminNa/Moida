// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** account.device_tokens */
export interface DeviceTokenRow {
  id: string;
  device_id: string;
  token_hash: string;
  prefix: string;
  expires_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}
export type DeviceTokenNew = Partial<DeviceTokenRow> & Pick<DeviceTokenRow, 'id' | 'device_id' | 'token_hash' | 'prefix'>;

/** account.devices.scopes (값 목록 CHECK) */
export const DEVICE_SCOPE = ['upload', 'read_public', 'read_all', 'tidy', 'write', 'run', 'sandbox', 'delegate', 'news', 'inbox'] as const;
export type DeviceScope = (typeof DEVICE_SCOPE)[number];
/** account.devices */
export interface DeviceRow {
  id: string;
  space_id: string;
  user_id: string | null;
  name: string;
  scopes: readonly DeviceScope[];
  meta: unknown;
  created_at: Date;
  last_seen_at: Date | null;
  revoked_at: Date | null;
  version: number;
  last_ip: string | null;
}
export type DeviceNew = Partial<DeviceRow> & Pick<DeviceRow, 'id' | 'space_id' | 'name'>;

/** account.login_links */
export interface LoginLinkRow {
  method: string;
  subject: string;
  user_id: string;
  label: string | null;
  created_at: Date;
}
export type LoginLinkNew = Partial<LoginLinkRow> & Pick<LoginLinkRow, 'method' | 'subject' | 'user_id'>;

/** account.member_sessions */
export interface MemberSessionRow {
  id: string;
  member_id: string;
  token_hash: string;
  expires_at: Date;
  ended_at: Date | null;
  created_at: Date;
}
export type MemberSessionNew = Partial<MemberSessionRow> & Pick<MemberSessionRow, 'id' | 'member_id' | 'token_hash' | 'expires_at'>;

/** account.members */
export interface MemberRow {
  id: string;
  space_id: string;
  email: string | null;
  email_key: string | null;
  name: string | null;
  terms_version: number;
  privacy_version: number;
  left_at: Date | null;
  version: number;
  created_at: Date;
}
export type MemberNew = Partial<MemberRow> & Pick<MemberRow, 'id' | 'space_id' | 'terms_version' | 'privacy_version'>;

/** account.oauth_clients */
export interface OauthClientRow {
  client_id: string;
  space_id: string;
  client_name: string | null;
  redirect_uris: readonly string[];
  created_at: Date;
}
export type OauthClientNew = Partial<OauthClientRow> & Pick<OauthClientRow, 'client_id' | 'space_id'>;

/** account.oauth_codes */
export interface OauthCodeRow {
  code_hash: string;
  client_id: string;
  device_draft: unknown;
  code_challenge: string;
  expires_at: Date;
  used_at: Date | null;
  redirect_uri: string;
}
export type OauthCodeNew = Partial<OauthCodeRow> & Pick<OauthCodeRow, 'code_hash' | 'client_id' | 'code_challenge' | 'expires_at' | 'redirect_uri'>;

/** account.oauth_tokens.kind (값 목록 CHECK) */
export const OAUTH_TOKEN_KIND = ['access', 'refresh'] as const;
export type OauthTokenKind = (typeof OAUTH_TOKEN_KIND)[number];
/** account.oauth_tokens */
export interface OauthTokenRow {
  id: string;
  device_id: string;
  client_id: string | null;
  kind: OauthTokenKind;
  token_hash: string;
  scopes: readonly string[];
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}
export type OauthTokenNew = Partial<OauthTokenRow> & Pick<OauthTokenRow, 'id' | 'device_id' | 'kind' | 'token_hash' | 'expires_at'>;

/** account.oidc_codes.subject_kind (값 목록 CHECK) */
export const OIDC_CODE_SUBJECT_KIND = ['owner', 'member', 'agent'] as const;
export type OidcCodeSubjectKind = (typeof OIDC_CODE_SUBJECT_KIND)[number];
/** account.oidc_codes */
export interface OidcCodeRow {
  id: string;
  space_id: string;
  code_hash: string;
  client_id: string;
  subject_kind: OidcCodeSubjectKind;
  subject_id: string;
  redirect_uri: string;
  nonce: string | null;
  code_challenge: string | null;
  expires_at: Date;
  used_at: Date | null;
  version: number;
  created_at: Date;
}
export type OidcCodeNew = Partial<OidcCodeRow> & Pick<OidcCodeRow, 'id' | 'space_id' | 'code_hash' | 'client_id' | 'subject_kind' | 'subject_id' | 'redirect_uri' | 'expires_at'>;

/** account.oidc_keys */
export interface OidcKeyRow {
  id: string;
  kid: string;
  private_ciphertext: Buffer;
  private_nonce: Buffer;
  public_jwk: unknown;
  version: number;
  created_at: Date;
}
export type OidcKeyNew = Partial<OidcKeyRow> & Pick<OidcKeyRow, 'id' | 'kid' | 'private_ciphertext' | 'private_nonce' | 'public_jwk'>;

/** account.settings */
export interface SettingRow {
  space_id: string;
  key: string;
  value: unknown;
  updated_at: Date;
}
export type SettingNew = Partial<SettingRow> & Pick<SettingRow, 'space_id' | 'key' | 'value'>;

/** account.space_members.role (값 목록 CHECK) */
export const SPACE_MEMBER_ROLE = ['owner', 'editor', 'viewer'] as const;
export type SpaceMemberRole = (typeof SPACE_MEMBER_ROLE)[number];
/** account.space_members */
export interface SpaceMemberRow {
  space_id: string;
  user_id: string;
  role: SpaceMemberRole;
  created_at: Date;
}
export type SpaceMemberNew = Partial<SpaceMemberRow> & Pick<SpaceMemberRow, 'space_id' | 'user_id' | 'role'>;

/** account.spaces */
export interface SpaceRow {
  id: string;
  slug: string;
  name: string;
  created_at: Date;
  version: number;
  logo_blob_hash: string | null;
}
export type SpaceNew = Partial<SpaceRow> & Pick<SpaceRow, 'id' | 'slug' | 'name'>;

/** account.terms.kind (값 목록 CHECK) */
export const TERM_KIND = ['terms', 'privacy'] as const;
export type TermKind = (typeof TERM_KIND)[number];
/** account.terms */
export interface TermRow {
  id: string;
  space_id: string;
  kind: TermKind;
  version: number;
  body: string;
  created_at: Date;
}
export type TermNew = Partial<TermRow> & Pick<TermRow, 'id' | 'space_id' | 'kind' | 'version' | 'body'>;

/** account.users */
export interface UserRow {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  created_at: Date;
  login: string;
  password_hash: string | null;
  password_changed_at: Date | null;
  version: number;
}
export type UserNew = Partial<UserRow> & Pick<UserRow, 'id' | 'login'>;

/** account.web_sessions */
export interface WebSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  ip: string | null;
  user_agent: string | null;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  last_seen_at: Date | null;
  last_ip: string | null;
}
export type WebSessionNew = Partial<WebSessionRow> & Pick<WebSessionRow, 'id' | 'user_id' | 'token_hash' | 'expires_at'>;
