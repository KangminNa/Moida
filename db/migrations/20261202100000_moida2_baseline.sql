-- migrate:up
-- Moida 2 새 기준 마이그레이션 (2026-12-02, docs/운영.md D2): 그전의 코어 마이그레이션 150개를 이 하나로 합쳤다.
-- 그전 파일의 설명 주석은 git 기록에 있다. 이미 깔린 Moida는 이 파일을 적용하지 못한다: 백업 → 새로 설치 → 복원 순서로 옮긴다.
-- 만든 방법: 그전 마이그레이션을 모두 적용한 DB의 pg_dump --schema-only (+ vault의 처음 값). 새 바뀜은 이 뒤의 새 파일로.

-- 앱 데이터의 회원 쪽 역할 (서버 전체의 것이라 있으면 그대로 쓴다, community · 원칙 10)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'moida_app') THEN
    CREATE ROLE moida_app NOLOGIN;
  END IF;
END
$$;
GRANT moida_app TO CURRENT_USER;

--
-- PostgreSQL database dump
--

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET LOCAL check_function_bodies = false;

--
-- Name: account; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA account;

--
-- Name: blog; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA blog;

--
-- Name: community; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA community;

--
-- Name: mcp; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA mcp;

--
-- Name: platform; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA platform;

--
-- Name: task; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA task;

--
-- Name: vault; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA vault;

--
-- Name: work; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA work;

--
-- Name: pg_bigm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_bigm WITH SCHEMA public;

--
-- Name: EXTENSION pg_bigm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_bigm IS 'text similarity measurement and index searching based on bigrams';

--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';

--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION vector IS 'vector data type and ivfflat and hnsw access methods';

--
-- Name: app_row_history(); Type: FUNCTION; Schema: community; Owner: -
--

CREATE FUNCTION community.app_row_history() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $_$
BEGIN
  EXECUTE format('INSERT INTO %I.%I (row_id, change, data) VALUES ($1, $2, $3)',
    TG_TABLE_SCHEMA, TG_TABLE_NAME || '__history')
    USING OLD.id, lower(TG_OP), to_jsonb(OLD);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $_$;

--
-- Name: forbid_update_delete(); Type: FUNCTION; Schema: platform; Owner: -
--

CREATE FUNCTION platform.forbid_update_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF current_setting('cairn.allow_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '%.% is append-only (% not allowed)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP;
END $$;

--
-- Name: uuid_v7(); Type: FUNCTION; Schema: platform; Owner: -
--

CREATE FUNCTION platform.uuid_v7() RETURNS uuid
    LANGUAGE plpgsql
    AS $$
DECLARE
  b bytea;
BEGIN
  b := substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
       || gen_random_bytes(10);
  b := set_byte(b, 6, (b'0111' || get_byte(b, 6)::bit(4))::bit(8)::int);
  b := set_byte(b, 8, (b'10' || get_byte(b, 8)::bit(6))::bit(8)::int);
  RETURN encode(b, 'hex')::uuid;
END $$;

--
-- Name: learned_rules_fixed(); Type: FUNCTION; Schema: task; Owner: -
--

CREATE FUNCTION task.learned_rules_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.scope IS DISTINCT FROM OLD.scope
    OR NEW.scope_key IS DISTINCT FROM OLD.scope_key OR NEW.seq IS DISTINCT FROM OLD.seq
    OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION '배운 규칙의 글 · 대상은 바꾸지 않아요 (새 규칙으로 고쳐요)';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: profile_notes_fixed(); Type: FUNCTION; Schema: task; Owner: -
--

CREATE FUNCTION task.profile_notes_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.block IS DISTINCT FROM OLD.block
    OR NEW.certainty IS DISTINCT FROM OLD.certainty OR NEW.written_by IS DISTINCT FROM OLD.written_by
    OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION '기록의 글 · 블록은 바꾸지 않아요 (옛 줄을 끝내고 새 줄을 써요)';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: skill_drafts_fixed(); Type: FUNCTION; Schema: task; Owner: -
--

CREATE FUNCTION task.skill_drafts_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.body IS DISTINCT FROM OLD.body OR NEW.base_hash IS DISTINCT FROM OLD.base_hash
    OR NEW.action IS DISTINCT FROM OLD.action OR NEW.roles IS DISTINCT FROM OLD.roles
    OR NEW.source_url IS DISTINCT FROM OLD.source_url
    OR NEW.task_id IS DISTINCT FROM OLD.task_id OR NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    RAISE EXCEPTION '제안한 스킬의 글은 바꾸지 않아요 (새로 제안해요)';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: task_runs_model_once(); Type: FUNCTION; Schema: task; Owner: -
--

CREATE FUNCTION task.task_runs_model_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (OLD.model IS NOT NULL AND NEW.model IS DISTINCT FROM OLD.model)
    OR (OLD.cli_session IS NOT NULL AND NEW.cli_session IS DISTINCT FROM OLD.cli_session)
    OR (OLD.resumed IS NOT NULL AND NEW.resumed IS DISTINCT FROM OLD.resumed)
    OR (to_jsonb(NEW) - 'model' - 'cli_session' - 'resumed')
      IS DISTINCT FROM (to_jsonb(OLD) - 'model' - 'cli_session' - 'resumed') THEN
    RAISE EXCEPTION 'task.task_runs: 실행 기록은 비어 있는 model · cli_session · resumed를 한 번 채우는 것 말고는 바꿀 수 없어요';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: device_tokens; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.device_tokens (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    device_id uuid NOT NULL,
    token_hash text NOT NULL,
    prefix text NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: devices; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.devices (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    user_id uuid,
    name text NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone,
    revoked_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    last_ip inet,
    CONSTRAINT devices_news_only CHECK (((NOT ('news'::text = ANY (scopes))) OR (scopes = ARRAY['news'::text]))),
    CONSTRAINT devices_sandbox_only CHECK (((NOT ('sandbox'::text = ANY (scopes))) OR (scopes <@ ARRAY['run'::text, 'sandbox'::text]))),
    CONSTRAINT devices_scopes_check CHECK ((scopes <@ ARRAY['upload'::text, 'read_public'::text, 'read_all'::text, 'tidy'::text, 'write'::text, 'run'::text, 'sandbox'::text, 'delegate'::text, 'news'::text, 'inbox'::text]))
);

--
-- Name: login_links; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.login_links (
    method text NOT NULL,
    subject text NOT NULL,
    user_id uuid NOT NULL,
    label text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: oauth_clients; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.oauth_clients (
    client_id text NOT NULL,
    space_id uuid NOT NULL,
    client_name text,
    redirect_uris text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: oauth_codes; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.oauth_codes (
    code_hash text NOT NULL,
    client_id text NOT NULL,
    device_draft jsonb DEFAULT '{}'::jsonb NOT NULL,
    code_challenge text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    redirect_uri text NOT NULL
);

--
-- Name: oauth_tokens; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.oauth_tokens (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    device_id uuid NOT NULL,
    client_id text,
    kind text NOT NULL,
    token_hash text NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oauth_tokens_kind_check CHECK ((kind = ANY (ARRAY['access'::text, 'refresh'::text])))
);

--
-- Name: settings; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.settings (
    space_id uuid NOT NULL,
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: space_members; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.space_members (
    space_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT space_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'editor'::text, 'viewer'::text])))
);

--
-- Name: spaces; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.spaces (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    logo_blob_hash text,
    CONSTRAINT spaces_logo_hash CHECK (((logo_blob_hash IS NULL) OR (logo_blob_hash ~ '^[0-9a-f]{64}$'::text)))
);

--
-- Name: users; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.users (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    display_name text,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    login text NOT NULL,
    password_hash text,
    password_changed_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT users_display_name_len CHECK (((display_name IS NULL) OR ((char_length(display_name) >= 1) AND (char_length(display_name) <= 40)))),
    CONSTRAINT users_login_check CHECK (((login ~ '^[a-z0-9_-]{3,40}$'::text) OR ((char_length(login) <= 254) AND (login = lower(login)) AND (login ~ '^[^\s@]{1,64}@[^\s@]+\.[^\s@.]+$'::text))))
);

--
-- Name: web_sessions; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.web_sessions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    ip inet,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    last_seen_at timestamp with time zone,
    last_ip inet
);

--
-- Name: app_code_versions; Type: TABLE; Schema: blog; Owner: -
--

CREATE TABLE blog.app_code_versions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid NOT NULL,
    space_id uuid NOT NULL,
    seq integer NOT NULL,
    files jsonb NOT NULL,
    source text NOT NULL,
    task_id uuid,
    run_id uuid,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    qa jsonb,
    CONSTRAINT app_code_versions_files_check CHECK ((jsonb_typeof(files) = 'array'::text)),
    CONSTRAINT app_code_versions_note_check CHECK ((char_length(note) <= 2000)),
    CONSTRAINT app_code_versions_seq_check CHECK ((seq >= 1)),
    CONSTRAINT app_code_versions_source_check CHECK ((source = ANY (ARRAY['starter'::text, 'upload'::text, 'task'::text, 'restore'::text]))),
    CONSTRAINT app_code_versions_task CHECK (((source = 'task'::text) = ((task_id IS NOT NULL) AND (run_id IS NOT NULL))))
);

--
-- Name: apps; Type: TABLE; Schema: blog; Owner: -
--

CREATE TABLE blog.apps (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    icon_blob_hash text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    code_seq integer,
    code_pending_seq integer,
    code_versions integer DEFAULT 0 NOT NULL,
    policy text DEFAULT ''::text NOT NULL,
    home boolean DEFAULT false NOT NULL,
    domain text,
    domain_checked_at timestamp with time zone,
    code_manifest jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT apps_code_pending CHECK (((code_pending_seq IS NULL) OR ((code_pending_seq >= 1) AND (code_pending_seq <= code_versions)))),
    CONSTRAINT apps_code_seq CHECK (((code_seq IS NULL) OR ((code_seq >= 1) AND (code_seq <= code_versions)))),
    CONSTRAINT apps_code_versions_check CHECK ((code_versions >= 0)),
    CONSTRAINT apps_description_check CHECK ((char_length(description) <= 200)),
    CONSTRAINT apps_domain_checked CHECK (((domain IS NOT NULL) OR (domain_checked_at IS NULL))),
    CONSTRAINT apps_domain_format CHECK (((domain IS NULL) OR (((char_length(domain) >= 4) AND (char_length(domain) <= 253)) AND (domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$'::text)))),
    CONSTRAINT apps_home_public CHECK (((NOT home) OR (visibility = 'public'::text))),
    CONSTRAINT apps_kind_check CHECK ((kind = ANY (ARRAY['blog'::text, 'magazine'::text, 'page'::text, 'community'::text]))),
    CONSTRAINT apps_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 40))),
    CONSTRAINT apps_policy_check CHECK ((char_length(policy) <= 4000)),
    CONSTRAINT apps_slug_check CHECK (((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND ((char_length(slug) >= 2) AND (char_length(slug) <= 30)))),
    CONSTRAINT apps_sort_check CHECK (((sort >= 0) AND (sort <= 1000))),
    CONSTRAINT apps_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'public'::text])))
);

--
-- Name: page_revisions; Type: TABLE; Schema: blog; Owner: -
--

CREATE TABLE blog.page_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    page_id uuid NOT NULL,
    seq integer NOT NULL,
    files jsonb NOT NULL,
    task_id uuid NOT NULL,
    run_id uuid NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT page_revisions_files_check CHECK ((jsonb_typeof(files) = 'array'::text)),
    CONSTRAINT page_revisions_seq_check CHECK ((seq >= 1))
);

--
-- Name: pages; Type: TABLE; Schema: blog; Owner: -
--

CREATE TABLE blog.pages (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    title text NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    current_seq integer NOT NULL,
    revisions integer NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    direction text DEFAULT ''::text NOT NULL,
    pending_seq integer,
    app_id uuid,
    CONSTRAINT pages_check CHECK (((pending_seq IS NULL) OR ((pending_seq >= 1) AND (pending_seq <= revisions)))),
    CONSTRAINT pages_current_check CHECK ((current_seq <= revisions)),
    CONSTRAINT pages_current_seq_check CHECK ((current_seq >= 1)),
    CONSTRAINT pages_direction_check CHECK ((char_length(direction) <= 4000)),
    CONSTRAINT pages_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80))),
    CONSTRAINT pages_revisions_check CHECK ((revisions >= 1)),
    CONSTRAINT pages_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 120))),
    CONSTRAINT pages_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'public'::text])))
);

--
-- Name: account_sessions; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.account_sessions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone,
    ended_at timestamp with time zone,
    account_id uuid NOT NULL,
    app_id uuid
);

--
-- Name: COLUMN account_sessions.app_id; Type: COMMENT; Schema: community; Owner: -
--

COMMENT ON COLUMN community.account_sessions.app_id IS '로그인한 앱. NULL이면 공통 앱 도메인에서 앱 없이 연 로그인 (그 도메인에서만 통한다)';

--
-- Name: accounts; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.accounts (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    login_id text,
    email text,
    password_hash text NOT NULL,
    password_changed_at timestamp with time zone NOT NULL,
    age_confirmed_at timestamp with time zone NOT NULL,
    terms_version integer,
    privacy_version integer,
    suspended_until timestamp with time zone,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone,
    left_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    news_agreed_at timestamp with time zone,
    CONSTRAINT accounts_email_check CHECK ((((char_length(email) >= 3) AND (char_length(email) <= 254)) AND (email = lower(email)))),
    CONSTRAINT accounts_login_id_check CHECK ((login_id ~ '^[a-z][a-z0-9_]{3,19}$'::text)),
    CONSTRAINT accounts_news_left CHECK (((left_at IS NULL) OR (news_agreed_at IS NULL))),
    CONSTRAINT accounts_privacy_version_check CHECK ((privacy_version > 0)),
    CONSTRAINT accounts_state_check CHECK ((((left_at IS NULL) AND (password_hash ~~ 'scrypt$%'::text) AND ((login_id IS NOT NULL) OR (email IS NOT NULL))) OR ((left_at IS NOT NULL) AND (login_id IS NULL) AND (email IS NULL) AND (password_hash = ''::text)))),
    CONSTRAINT accounts_terms_version_check CHECK ((terms_version > 0))
);

--
-- Name: app_function_calls; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.app_function_calls (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    fn text NOT NULL,
    trigger text NOT NULL,
    seq integer NOT NULL,
    result text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ms integer NOT NULL,
    log text DEFAULT ''::text NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT app_function_calls_error_check CHECK ((char_length(error) <= 1000)),
    CONSTRAINT app_function_calls_fn_check CHECK ((fn ~ '^[a-z][a-z0-9_]{0,39}$'::text)),
    CONSTRAINT app_function_calls_log_check CHECK ((octet_length(log) <= 8192)),
    CONSTRAINT app_function_calls_ms_check CHECK ((ms >= 0)),
    CONSTRAINT app_function_calls_result_check CHECK ((result = ANY (ARRAY['ok'::text, 'error'::text, 'timeout'::text, 'oom'::text, 'refused'::text]))),
    CONSTRAINT app_function_calls_trigger_check CHECK ((trigger = ANY (ARRAY['call'::text, 'schedule'::text, 'event'::text, 'webhook'::text, 'admin'::text])))
);

--
-- Name: app_functions; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.app_functions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    applied_seq integer NOT NULL,
    functions jsonb DEFAULT '{}'::jsonb NOT NULL,
    outbound text[] DEFAULT '{}'::text[] NOT NULL,
    secrets text[] DEFAULT '{}'::text[] NOT NULL,
    code jsonb DEFAULT '{}'::jsonb NOT NULL,
    due jsonb DEFAULT '{}'::jsonb NOT NULL,
    next_due_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    modules text[] DEFAULT '{}'::text[] NOT NULL,
    shown_order integer
);

--
-- Name: app_row_tasks; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.app_row_tasks (
    row_id uuid NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    table_name text NOT NULL,
    task_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT app_row_tasks_table_name_check CHECK ((table_name ~ '^[a-z][a-z0-9_]{0,39}$'::text))
);

--
-- Name: app_secrets; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.app_secrets (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    name text NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT app_secrets_name_check CHECK ((name ~ '^[A-Z][A-Z0-9_]{0,63}$'::text))
);

--
-- Name: app_table_marks; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.app_table_marks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    shown_order integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL
);

--
-- Name: app_tables; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.app_tables (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid NOT NULL,
    name text NOT NULL,
    columns jsonb NOT NULL,
    read_rule text NOT NULL,
    write_rule text NOT NULL,
    open boolean DEFAULT true NOT NULL,
    applied_seq integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    space_id uuid NOT NULL,
    publish boolean DEFAULT false NOT NULL,
    history boolean DEFAULT false NOT NULL,
    feed jsonb,
    CONSTRAINT app_tables_feed CHECK (((feed IS NULL) OR (publish AND (jsonb_typeof(feed) = 'object'::text)))),
    CONSTRAINT app_tables_name_check CHECK ((name ~ '^[a-z][a-z0-9_]{0,39}$'::text)),
    CONSTRAINT app_tables_read_rule_check CHECK ((read_rule = ANY (ARRAY['anyone'::text, 'member'::text, 'owner'::text, 'admin'::text]))),
    CONSTRAINT app_tables_write_rule_check CHECK ((write_rule = ANY (ARRAY['member'::text, 'owner'::text, 'admin'::text])))
);

--
-- Name: comments; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.comments (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    topic_id uuid NOT NULL,
    app_id uuid NOT NULL,
    member_id uuid NOT NULL,
    body text NOT NULL,
    body_key text NOT NULL,
    state text DEFAULT 'shown'::text NOT NULL,
    request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    hidden_by text,
    decided_at timestamp with time zone,
    CONSTRAINT comments_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT comments_body_key_check CHECK ((body_key ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT comments_hidden_by CHECK (((state = 'hidden'::text) = (hidden_by IS NOT NULL))),
    CONSTRAINT comments_hidden_by_check CHECK ((hidden_by = ANY (ARRAY['reports'::text, 'owner'::text]))),
    CONSTRAINT comments_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT comments_state_check CHECK ((state = ANY (ARRAY['shown'::text, 'hidden'::text, 'removed'::text, 'deleted'::text])))
);

--
-- Name: decisions; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.decisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid NOT NULL,
    topic_id uuid,
    comment_id uuid,
    member_id uuid,
    action text NOT NULL,
    by_kind text NOT NULL,
    by_id uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT decisions_action_check CHECK ((action = ANY (ARRAY['hide'::text, 'show'::text, 'remove'::text, 'block'::text, 'unblock'::text, 'reset_password'::text]))),
    CONSTRAINT decisions_by_kind_check CHECK ((by_kind = ANY (ARRAY['system'::text, 'owner'::text, 'approved'::text]))),
    CONSTRAINT decisions_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT decisions_target CHECK ((num_nonnulls(topic_id, comment_id, member_id) = 1))
);

--
-- Name: members; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.members (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid NOT NULL,
    nickname text NOT NULL,
    nickname_key text NOT NULL,
    age_confirmed_at timestamp with time zone NOT NULL,
    blocked_until timestamp with time zone,
    block_note text,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    renamed_at timestamp with time zone,
    last_seen_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    terms_version integer,
    privacy_version integer,
    left_at timestamp with time zone,
    account_id uuid,
    notify_mail_at timestamp with time zone,
    news_mail_at timestamp with time zone,
    CONSTRAINT members_account_check CHECK ((((left_at IS NULL) AND (account_id IS NOT NULL)) OR ((left_at IS NOT NULL) AND (account_id IS NULL) AND (nickname_key = ('left:'::text || id))))),
    CONSTRAINT members_block_note_check CHECK ((char_length(block_note) <= 500)),
    CONSTRAINT members_nickname_check CHECK (((char_length(nickname) >= 2) AND (char_length(nickname) <= 20))),
    CONSTRAINT members_privacy_version_check CHECK ((privacy_version > 0)),
    CONSTRAINT members_terms_version_check CHECK ((terms_version > 0))
);

--
-- Name: reports; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.reports (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid NOT NULL,
    topic_id uuid,
    comment_id uuid,
    member_id uuid NOT NULL,
    reason text NOT NULL,
    note text,
    state text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT reports_closed CHECK (((state = 'open'::text) = (closed_at IS NULL))),
    CONSTRAINT reports_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT reports_reason_check CHECK ((reason = ANY (ARRAY['spam'::text, 'abuse'::text, 'illegal'::text, 'privacy'::text, 'other'::text]))),
    CONSTRAINT reports_state_check CHECK ((state = ANY (ARRAY['open'::text, 'accepted'::text, 'dismissed'::text]))),
    CONSTRAINT reports_target CHECK (((topic_id IS NULL) <> (comment_id IS NULL)))
);

--
-- Name: terms; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.terms (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid,
    kind text NOT NULL,
    version integer NOT NULL,
    body text NOT NULL,
    by_kind text NOT NULL,
    by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    space_id uuid,
    CONSTRAINT terms_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 50000))),
    CONSTRAINT terms_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'approved'::text]))),
    CONSTRAINT terms_kind_check CHECK ((kind = ANY (ARRAY['terms'::text, 'privacy'::text]))),
    CONSTRAINT terms_owner_check CHECK ((num_nonnulls(app_id, space_id) = 1)),
    CONSTRAINT terms_version_check CHECK ((version > 0))
);

--
-- Name: topic_revisions; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.topic_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    topic_id uuid NOT NULL,
    seq integer NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT topic_revisions_seq_check CHECK ((seq >= 1))
);

--
-- Name: topics; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.topics (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid NOT NULL,
    member_id uuid NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    body_key text NOT NULL,
    state text DEFAULT 'shown'::text NOT NULL,
    revisions integer DEFAULT 1 NOT NULL,
    request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    edited_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    hidden_by text,
    decided_at timestamp with time zone,
    CONSTRAINT topics_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 20000))),
    CONSTRAINT topics_body_key_check CHECK ((body_key ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT topics_hidden_by CHECK (((state = 'hidden'::text) = (hidden_by IS NOT NULL))),
    CONSTRAINT topics_hidden_by_check CHECK ((hidden_by = ANY (ARRAY['reports'::text, 'owner'::text]))),
    CONSTRAINT topics_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT topics_revisions_check CHECK ((revisions >= 1)),
    CONSTRAINT topics_state_check CHECK ((state = ANY (ARRAY['shown'::text, 'hidden'::text, 'removed'::text, 'deleted'::text]))),
    CONSTRAINT topics_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 100)))
);

--
-- Name: tool_text_revisions; Type: TABLE; Schema: mcp; Owner: -
--

CREATE TABLE mcp.tool_text_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    tool_text_id uuid NOT NULL,
    revision integer NOT NULL,
    description text NOT NULL,
    input jsonb DEFAULT '{}'::jsonb NOT NULL,
    based_on text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tool_text_revisions_based_on_check CHECK ((based_on ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT tool_text_revisions_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 4000))),
    CONSTRAINT tool_text_revisions_input_check CHECK ((jsonb_typeof(input) = 'object'::text)),
    CONSTRAINT tool_text_revisions_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT tool_text_revisions_revision_check CHECK ((revision > 0))
);

--
-- Name: tool_texts; Type: TABLE; Schema: mcp; Owner: -
--

CREATE TABLE mcp.tool_texts (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    tool text NOT NULL,
    active_revision integer,
    revisions integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tool_texts_active_exists CHECK (((active_revision IS NULL) OR (active_revision <= revisions))),
    CONSTRAINT tool_texts_active_revision_check CHECK ((active_revision > 0)),
    CONSTRAINT tool_texts_revisions_check CHECK ((revisions >= 0)),
    CONSTRAINT tool_texts_tool_check CHECK ((tool ~ '^[a-z][a-z0-9_]{0,63}$'::text))
);

--
-- Name: blobs; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.blobs (
    hash text NOT NULL,
    mime text NOT NULL,
    size_bytes bigint NOT NULL,
    width integer,
    height integer,
    storage_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT blobs_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT blobs_size_bytes_check CHECK ((size_bytes >= 0))
);

--
-- Name: idempotency; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.idempotency (
    device_id uuid NOT NULL,
    request_id text NOT NULL,
    tool text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: notice_settings; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.notice_settings (
    space_id uuid NOT NULL,
    digest text DEFAULT 'hourly'::text NOT NULL,
    digest_minute integer DEFAULT 540 NOT NULL,
    quiet_start integer,
    quiet_end integer,
    time_zone text DEFAULT 'UTC'::text NOT NULL,
    routes jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    mail jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT notice_settings_digest_check CHECK ((digest = ANY (ARRAY['hourly'::text, 'daily'::text]))),
    CONSTRAINT notice_settings_digest_minute_check CHECK (((digest_minute >= 0) AND (digest_minute <= 1439))),
    CONSTRAINT notice_settings_mail_check CHECK ((jsonb_typeof(mail) = 'object'::text)),
    CONSTRAINT notice_settings_quiet_check CHECK (((quiet_start IS NULL) = (quiet_end IS NULL))),
    CONSTRAINT notice_settings_quiet_end_check CHECK (((quiet_end >= 0) AND (quiet_end <= 1439))),
    CONSTRAINT notice_settings_quiet_start_check CHECK (((quiet_start >= 0) AND (quiet_start <= 1439))),
    CONSTRAINT notice_settings_routes_check CHECK ((jsonb_typeof(routes) = 'object'::text))
);

--
-- Name: notifications; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.notifications (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    severity text NOT NULL,
    group_key text,
    title text NOT NULL,
    body text,
    link text,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone,
    push_sent_at timestamp with time zone,
    CONSTRAINT notifications_severity_check CHECK ((severity = ANY (ARRAY['immediate'::text, 'digest'::text, 'log'::text])))
);

--
-- Name: outbox; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.outbox (
    id bigint NOT NULL,
    space_id uuid NOT NULL,
    topic text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone,
    last_error text,
    failed_at timestamp with time zone,
    trace_id uuid
);

--
-- Name: outbox_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

ALTER TABLE platform.outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME platform.outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: plugin_settings; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.plugin_settings (
    plugin text NOT NULL,
    key text NOT NULL,
    value text,
    secret_ciphertext bytea,
    secret_nonce bytea,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text,
    CONSTRAINT plugin_settings_check CHECK (((value IS NULL) <> (secret_ciphertext IS NULL))),
    CONSTRAINT plugin_settings_check1 CHECK (((secret_ciphertext IS NULL) = (secret_nonce IS NULL)))
);

--
-- Name: plugins; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.plugins (
    name text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    version text NOT NULL,
    granted_uses text[] DEFAULT '{}'::text[] NOT NULL,
    enabled_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text
);

--
-- Name: push_subscriptions; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.push_subscriptions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_success_at timestamp with time zone,
    fail_count integer DEFAULT 0 NOT NULL,
    space_id uuid NOT NULL
);

--
-- Name: security_events; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.security_events (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid,
    kind text NOT NULL,
    ip text,
    place text,
    user_agent text,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    count integer DEFAULT 1 NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    last_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT security_events_count_check CHECK ((count >= 1)),
    CONSTRAINT security_events_ip_check CHECK ((char_length(ip) <= 64)),
    CONSTRAINT security_events_kind_check CHECK (((kind ~ '^[a-z]+(\.[a-z_]+)+$'::text) AND (char_length(kind) <= 60))),
    CONSTRAINT security_events_place_check CHECK ((char_length(place) <= 64)),
    CONSTRAINT security_events_user_agent_check CHECK ((char_length(user_agent) <= 200))
);

--
-- Name: agent_revisions; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.agent_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    agent_id uuid NOT NULL,
    revision integer NOT NULL,
    settings jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_revisions_revision_check CHECK ((revision > 0)),
    CONSTRAINT agent_revisions_settings_check CHECK ((jsonb_typeof(settings) = 'object'::text))
);

--
-- Name: agents; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.agents (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    role text DEFAULT ''::text NOT NULL,
    tool text NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    approval_actions text[] DEFAULT '{}'::text[] NOT NULL,
    monthly_limit bigint,
    status text DEFAULT 'active'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    five_hour_limit bigint,
    plan_stop_percent integer,
    settings_revision integer DEFAULT 1 NOT NULL,
    deleted_at timestamp with time zone,
    runner_id uuid,
    reviewer_id uuid,
    model text DEFAULT ''::text NOT NULL,
    effort text DEFAULT ''::text NOT NULL,
    external_tools text[] DEFAULT '{}'::text[] NOT NULL,
    lead boolean DEFAULT false NOT NULL,
    reviewer_approves boolean DEFAULT false NOT NULL,
    preset text,
    review_rounds smallint DEFAULT 3 NOT NULL,
    CONSTRAINT agents_effort_check CHECK ((effort = ANY (ARRAY[''::text, 'low'::text, 'medium'::text, 'high'::text, 'xhigh'::text, 'max'::text]))),
    CONSTRAINT agents_external_tools_check CHECK ((cardinality(external_tools) <= 10)),
    CONSTRAINT agents_five_hour_limit_check CHECK ((five_hour_limit > 0)),
    CONSTRAINT agents_model_check CHECK ((char_length(model) <= 80)),
    CONSTRAINT agents_monthly_limit_check CHECK ((monthly_limit > 0)),
    CONSTRAINT agents_plan_stop_percent_check CHECK (((plan_stop_percent >= 1) AND (plan_stop_percent <= 100))),
    CONSTRAINT agents_preset_not_lead CHECK ((NOT (lead AND (preset IS NOT NULL)))),
    CONSTRAINT agents_review_rounds_check CHECK (((review_rounds >= 1) AND (review_rounds <= 5))),
    CONSTRAINT agents_reviewer_other CHECK (((reviewer_id IS NULL) OR (reviewer_id <> id))),
    CONSTRAINT agents_scopes_check CHECK ((scopes <@ ARRAY['upload'::text, 'read_public'::text, 'read_all'::text, 'tidy'::text, 'write'::text, 'browse'::text, 'code'::text, 'make'::text])),
    CONSTRAINT agents_settings_revision_check CHECK ((settings_revision > 0)),
    CONSTRAINT agents_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text]))),
    CONSTRAINT agents_tool_check CHECK ((tool = ANY (ARRAY['claude'::text, 'codex'::text, 'gemini'::text])))
);

--
-- Name: ai_logins; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.ai_logins (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    tool text NOT NULL,
    secret bytea NOT NULL,
    nonce bytea NOT NULL,
    expires_at timestamp with time zone,
    checked_at timestamp with time zone,
    last_error text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    method text DEFAULT 'subscription'::text NOT NULL,
    CONSTRAINT ai_logins_method_check CHECK ((method = ANY (ARRAY['subscription'::text, 'api_key'::text]))),
    CONSTRAINT ai_logins_tool_check CHECK ((tool = ANY (ARRAY['claude'::text, 'codex'::text, 'gemini'::text])))
);

--
-- Name: ai_prices; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.ai_prices (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    tool text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    input_micros bigint NOT NULL,
    output_micros bigint NOT NULL,
    cache_read_micros bigint NOT NULL,
    cache_write_micros bigint NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_prices_cache_read_micros_check CHECK ((cache_read_micros >= 0)),
    CONSTRAINT ai_prices_cache_write_micros_check CHECK ((cache_write_micros >= 0)),
    CONSTRAINT ai_prices_input_micros_check CHECK ((input_micros >= 0)),
    CONSTRAINT ai_prices_model_check CHECK ((char_length(model) <= 120)),
    CONSTRAINT ai_prices_output_micros_check CHECK ((output_micros >= 0)),
    CONSTRAINT ai_prices_tool_check CHECK ((char_length(tool) <= 40))
);

--
-- Name: api_calls; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.api_calls (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    connector_id uuid NOT NULL,
    operation text NOT NULL,
    effect text NOT NULL,
    task_id uuid,
    run_id uuid,
    agent_id uuid,
    request_id text NOT NULL,
    input jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text NOT NULL,
    held_reason text,
    approval_id uuid,
    answer jsonb,
    vars jsonb DEFAULT '{}'::jsonb NOT NULL,
    file_urls text[] DEFAULT '{}'::text[] NOT NULL,
    output_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    error text,
    polls integer DEFAULT 0 NOT NULL,
    next_at timestamp with time zone,
    give_up_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT api_calls_effect_check CHECK ((effect = ANY (ARRAY['read'::text, 'spend'::text, 'write'::text]))),
    CONSTRAINT api_calls_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT api_calls_file_urls_check CHECK ((cardinality(file_urls) <= 10)),
    CONSTRAINT api_calls_held_reason_check CHECK ((held_reason = ANY (ARRAY['write'::text, 'limit'::text]))),
    CONSTRAINT api_calls_input_size CHECK ((pg_column_size(input) <= 32768)),
    CONSTRAINT api_calls_operation_check CHECK (((char_length(operation) >= 1) AND (char_length(operation) <= 40))),
    CONSTRAINT api_calls_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT api_calls_status_check CHECK ((status = ANY (ARRAY['held'::text, 'running'::text, 'polling'::text, 'fetching'::text, 'done'::text, 'failed'::text, 'refused'::text])))
);

--
-- Name: api_connectors; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.api_connectors (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    title text NOT NULL,
    base text NOT NULL,
    spec jsonb NOT NULL,
    pending_spec jsonb,
    history jsonb DEFAULT '[]'::jsonb NOT NULL,
    secret bytea,
    nonce bytea,
    status text DEFAULT 'proposed'::text NOT NULL,
    daily_max integer DEFAULT 20 NOT NULL,
    source jsonb DEFAULT '{}'::jsonb NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    proposed_by uuid,
    last_used_at timestamp with time zone,
    last_error text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    auth text DEFAULT 'header'::text NOT NULL,
    oauth jsonb DEFAULT '{}'::jsonb NOT NULL,
    oauth_pending text,
    token bytea,
    token_nonce bytea,
    token_expires_at timestamp with time zone,
    token_refresh_at timestamp with time zone,
    oauth_error text,
    oauth_client_id text,
    oauth_client_secret bytea,
    oauth_client_nonce bytea,
    CONSTRAINT api_connectors_auth_check CHECK ((auth = ANY (ARRAY['header'::text, 'oauth'::text]))),
    CONSTRAINT api_connectors_base_check CHECK (((base ~ '^(https://|http://127\.0\.0\.1[:/])'::text) AND (char_length(base) <= 300))),
    CONSTRAINT api_connectors_client_pair CHECK (((oauth_client_secret IS NULL) = (oauth_client_nonce IS NULL))),
    CONSTRAINT api_connectors_client_secret_id CHECK (((oauth_client_secret IS NULL) OR (oauth_client_id IS NOT NULL))),
    CONSTRAINT api_connectors_daily_max_check CHECK (((daily_max >= 0) AND (daily_max <= 1000))),
    CONSTRAINT api_connectors_last_error_check CHECK ((char_length(last_error) <= 300)),
    CONSTRAINT api_connectors_login_oauth CHECK (((auth = 'oauth'::text) OR ((token IS NULL) AND (oauth_pending IS NULL)))),
    CONSTRAINT api_connectors_name_check CHECK ((name ~ '^[a-z][a-z0-9-]{1,29}$'::text)),
    CONSTRAINT api_connectors_note_check CHECK ((char_length(note) <= 1000)),
    CONSTRAINT api_connectors_oauth_check CHECK ((jsonb_typeof(oauth) = 'object'::text)),
    CONSTRAINT api_connectors_oauth_client_id_check CHECK (((char_length(oauth_client_id) >= 1) AND (char_length(oauth_client_id) <= 500))),
    CONSTRAINT api_connectors_oauth_error_check CHECK (((char_length(oauth_error) >= 1) AND (char_length(oauth_error) <= 300))),
    CONSTRAINT api_connectors_oauth_pending_check CHECK ((char_length(oauth_pending) <= 2000)),
    CONSTRAINT api_connectors_secret_pair CHECK (((secret IS NULL) = (nonce IS NULL))),
    CONSTRAINT api_connectors_spec_size CHECK ((pg_column_size(spec) <= 65536)),
    CONSTRAINT api_connectors_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'active'::text, 'off'::text]))),
    CONSTRAINT api_connectors_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 60))),
    CONSTRAINT api_connectors_token_pair CHECK (((token IS NULL) = (token_nonce IS NULL))),
    CONSTRAINT api_connectors_token_times CHECK (((token IS NOT NULL) OR ((token_expires_at IS NULL) AND (token_refresh_at IS NULL))))
);

--
-- Name: approvals; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.approvals (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid,
    agent_id uuid,
    action text NOT NULL,
    target_kind text NOT NULL,
    target_id uuid NOT NULL,
    target_version integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    note text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    chat_id uuid,
    card_id uuid,
    payload jsonb,
    inspected_at timestamp with time zone,
    agent_decided boolean DEFAULT false NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT approvals_payload_check CHECK (((payload IS NULL) OR (jsonb_typeof(payload) = 'object'::text))),
    CONSTRAINT approvals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'revision_requested'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text])))
);

--
-- Name: chat_updates; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.chat_updates (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    n bigint NOT NULL,
    tx xid8 DEFAULT pg_current_xact_id() NOT NULL,
    space_id uuid NOT NULL,
    chat_id uuid NOT NULL,
    kind text NOT NULL,
    task_id uuid,
    agent_id uuid,
    text text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    choices uuid[],
    data jsonb,
    CONSTRAINT chat_updates_choices CHECK (((choices IS NULL) OR (kind = 'question'::text))),
    CONSTRAINT chat_updates_data_check CHECK (((data IS NULL) OR (jsonb_typeof(data) = 'object'::text))),
    CONSTRAINT chat_updates_kind_check CHECK ((kind = ANY (ARRAY['member_done'::text, 'member_failed'::text, 'progress'::text, 'decision'::text, 'assumption'::text, 'appended'::text, 'reply'::text, 'final'::text, 'failed'::text, 'review'::text, 'question'::text, 'routed'::text]))),
    CONSTRAINT chat_updates_text_check CHECK (((char_length(text) >= 1) AND (char_length(text) <= 2000)))
);

--
-- Name: chat_updates_n_seq; Type: SEQUENCE; Schema: task; Owner: -
--

ALTER TABLE task.chat_updates ALTER COLUMN n ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME task.chat_updates_n_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: chats; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.chats (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    agent_id uuid,
    title text NOT NULL,
    turns integer DEFAULT 0 NOT NULL,
    request_id text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    device_id uuid,
    goal text,
    project text,
    deliver text,
    pending text,
    model text,
    effort text,
    pending_refs jsonb,
    app_id uuid,
    deleted_at timestamp with time zone,
    stop_mode text DEFAULT 'confirm'::text NOT NULL,
    pinned_at timestamp with time zone,
    CONSTRAINT chats_deliver_check CHECK ((deliver = ANY (ARRAY['answer'::text, 'file'::text, 'html'::text, 'app_code'::text, 'blog'::text, 'browser'::text, 'code'::text, 'setting'::text]))),
    CONSTRAINT chats_effort_check CHECK ((effort = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'xhigh'::text, 'max'::text]))),
    CONSTRAINT chats_goal_check CHECK ((char_length(goal) <= 300)),
    CONSTRAINT chats_model_check CHECK (((char_length(model) >= 1) AND (char_length(model) <= 80))),
    CONSTRAINT chats_pending CHECK (((agent_id IS NULL) = (pending IS NOT NULL))),
    CONSTRAINT chats_pending_refs_check CHECK (((pending_refs IS NULL) OR (jsonb_typeof(pending_refs) = 'array'::text))),
    CONSTRAINT chats_project_check CHECK ((char_length(project) <= 200)),
    CONSTRAINT chats_stop_mode_check CHECK ((stop_mode = ANY (ARRAY['all'::text, 'confirm'::text, 'end'::text]))),
    CONSTRAINT chats_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 80))),
    CONSTRAINT chats_turns_check CHECK ((turns >= 0))
);

--
-- Name: external_tools; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.external_tools (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    title text NOT NULL,
    url text NOT NULL,
    header_name text,
    secret bytea,
    nonce bytea,
    status text DEFAULT 'active'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    proposed_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    catalog jsonb DEFAULT '[]'::jsonb NOT NULL,
    checked_at timestamp with time zone,
    check_error text,
    last_used_at timestamp with time zone,
    last_failed_at timestamp with time zone,
    last_error text,
    auth text DEFAULT 'header'::text NOT NULL,
    oauth jsonb DEFAULT '{}'::jsonb NOT NULL,
    oauth_pending text,
    token bytea,
    token_nonce bytea,
    token_expires_at timestamp with time zone,
    token_refresh_at timestamp with time zone,
    oauth_error text,
    catalog_pending jsonb,
    catalog_changed_at timestamp with time zone,
    oauth_client_id text,
    oauth_client_secret bytea,
    oauth_client_nonce bytea,
    CONSTRAINT external_tools_auth_check CHECK ((auth = ANY (ARRAY['header'::text, 'oauth'::text]))),
    CONSTRAINT external_tools_catalog_check CHECK (((jsonb_typeof(catalog) = 'array'::text) AND (jsonb_array_length(catalog) <= 100))),
    CONSTRAINT external_tools_catalog_pending_check CHECK (((catalog_pending IS NULL) OR ((jsonb_typeof(catalog_pending) = 'array'::text) AND (jsonb_array_length(catalog_pending) <= 100)))),
    CONSTRAINT external_tools_check_error_at CHECK (((check_error IS NULL) OR (checked_at IS NOT NULL))),
    CONSTRAINT external_tools_check_error_check CHECK (((char_length(check_error) >= 1) AND (char_length(check_error) <= 500))),
    CONSTRAINT external_tools_client_pair CHECK (((oauth_client_secret IS NULL) = (oauth_client_nonce IS NULL))),
    CONSTRAINT external_tools_client_secret_id CHECK (((oauth_client_secret IS NULL) OR (oauth_client_id IS NOT NULL))),
    CONSTRAINT external_tools_header_name_check CHECK ((header_name ~ '^[A-Za-z0-9-]{1,40}$'::text)),
    CONSTRAINT external_tools_last_error_check CHECK (((char_length(last_error) >= 1) AND (char_length(last_error) <= 500))),
    CONSTRAINT external_tools_login_oauth CHECK (((auth = 'oauth'::text) OR ((token IS NULL) AND (oauth_pending IS NULL)))),
    CONSTRAINT external_tools_name_check CHECK ((name ~ '^[a-z][a-z0-9-]{1,29}$'::text)),
    CONSTRAINT external_tools_note_check CHECK ((char_length(note) <= 1000)),
    CONSTRAINT external_tools_oauth_check CHECK ((jsonb_typeof(oauth) = 'object'::text)),
    CONSTRAINT external_tools_oauth_client_id_check CHECK (((char_length(oauth_client_id) >= 1) AND (char_length(oauth_client_id) <= 500))),
    CONSTRAINT external_tools_oauth_error_check CHECK (((char_length(oauth_error) >= 1) AND (char_length(oauth_error) <= 300))),
    CONSTRAINT external_tools_oauth_header CHECK (((auth = 'header'::text) OR ((header_name IS NULL) AND (secret IS NULL)))),
    CONSTRAINT external_tools_oauth_pending_check CHECK ((char_length(oauth_pending) <= 2000)),
    CONSTRAINT external_tools_secret_header CHECK (((secret IS NULL) OR (header_name IS NOT NULL))),
    CONSTRAINT external_tools_secret_pair CHECK (((secret IS NULL) = (nonce IS NULL))),
    CONSTRAINT external_tools_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'active'::text, 'off'::text]))),
    CONSTRAINT external_tools_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 60))),
    CONSTRAINT external_tools_token_pair CHECK (((token IS NULL) = (token_nonce IS NULL))),
    CONSTRAINT external_tools_token_times CHECK (((token IS NOT NULL) OR ((token_expires_at IS NULL) AND (token_refresh_at IS NULL)))),
    CONSTRAINT external_tools_url_check CHECK (((url ~ '^https://'::text) AND (char_length(url) <= 500)))
);

--
-- Name: golden_tasks; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.golden_tasks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    source_task_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    title text NOT NULL,
    instruction text NOT NULL,
    criteria text[] NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    note text,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT golden_tasks_criteria_check CHECK (((cardinality(criteria) >= 1) AND (cardinality(criteria) <= 8))),
    CONSTRAINT golden_tasks_instruction_check CHECK (((char_length(instruction) >= 1) AND (char_length(instruction) <= 20000))),
    CONSTRAINT golden_tasks_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT golden_tasks_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'active'::text, 'retired'::text]))),
    CONSTRAINT golden_tasks_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);

--
-- Name: learned_rules; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.learned_rules (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    seq integer NOT NULL,
    scope text NOT NULL,
    scope_key text,
    body text NOT NULL,
    helpful integer DEFAULT 0 NOT NULL,
    harmful integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    approval_id uuid,
    replaced_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    CONSTRAINT learned_rules_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 300))),
    CONSTRAINT learned_rules_harmful_check CHECK ((harmful >= 0)),
    CONSTRAINT learned_rules_helpful_check CHECK ((helpful >= 0)),
    CONSTRAINT learned_rules_retired CHECK (((status = 'retired'::text) = (retired_at IS NOT NULL))),
    CONSTRAINT learned_rules_scope_check CHECK ((scope = ANY (ARRAY['all'::text, 'role'::text, 'app'::text]))),
    CONSTRAINT learned_rules_scope_key CHECK (((scope = 'all'::text) = (scope_key IS NULL))),
    CONSTRAINT learned_rules_scope_key_check CHECK (((char_length(scope_key) >= 1) AND (char_length(scope_key) <= 64))),
    CONSTRAINT learned_rules_seq_check CHECK ((seq >= 1)),
    CONSTRAINT learned_rules_status_check CHECK ((status = ANY (ARRAY['active'::text, 'retired'::text])))
);

--
-- Name: output_shares; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.output_shares (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    output_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT output_shares_period CHECK (((expires_at > created_at) AND (expires_at <= (created_at + '31 days'::interval))))
);

--
-- Name: outputs; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.outputs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid,
    run_id uuid,
    name text NOT NULL,
    kind text NOT NULL,
    mime text NOT NULL,
    size_bytes bigint NOT NULL,
    blob_hash text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    purge_after timestamp with time zone,
    card_id uuid,
    shot boolean DEFAULT false NOT NULL,
    CONSTRAINT outputs_blob_hash_check CHECK ((blob_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT outputs_kind_check CHECK ((kind = ANY (ARRAY['document'::text, 'slides'::text, 'sheet'::text, 'image'::text, 'video'::text, 'other'::text]))),
    CONSTRAINT outputs_mime_check CHECK (((char_length(mime) >= 1) AND (char_length(mime) <= 120))),
    CONSTRAINT outputs_name_check CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 120)) AND (name !~ '[/\\[:cntrl:]]'::text) AND ("left"(name, 1) <> '.'::text))),
    CONSTRAINT outputs_origin CHECK (((task_id IS NULL) = (run_id IS NULL))),
    CONSTRAINT outputs_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= 104857600))),
    CONSTRAINT outputs_trash CHECK (((deleted_at IS NULL) = (purge_after IS NULL)))
);

--
-- Name: plan_usage; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.plan_usage (
    space_id uuid NOT NULL,
    tool text NOT NULL,
    period text NOT NULL,
    percent integer NOT NULL,
    resets_at timestamp with time zone NOT NULL,
    status text,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT plan_usage_percent_check CHECK (((percent >= 0) AND (percent <= 1000))),
    CONSTRAINT plan_usage_period_check CHECK ((period = ANY (ARRAY['five_hour'::text, 'seven_day'::text]))),
    CONSTRAINT plan_usage_status_check CHECK ((status = ANY (ARRAY['allowed'::text, 'allowed_warning'::text, 'rejected'::text]))),
    CONSTRAINT plan_usage_tool_check CHECK ((tool = ANY (ARRAY['claude'::text, 'codex'::text, 'gemini'::text])))
);

--
-- Name: profile_notes; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.profile_notes (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    block text NOT NULL,
    body text NOT NULL,
    certainty text NOT NULL,
    written_by text NOT NULL,
    source text,
    approval_id uuid,
    ended_at timestamp with time zone,
    ended_by text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profile_notes_block_check CHECK ((block = ANY (ARRAY['me'::text, 'company'::text, 'work'::text]))),
    CONSTRAINT profile_notes_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 300))),
    CONSTRAINT profile_notes_certainty_check CHECK ((certainty = ANY (ARRAY['stated'::text, 'inferred'::text]))),
    CONSTRAINT profile_notes_ended CHECK (((ended_at IS NULL) = (ended_by IS NULL))),
    CONSTRAINT profile_notes_ended_by_check CHECK ((ended_by = ANY (ARRAY['owner'::text, 'ai'::text]))),
    CONSTRAINT profile_notes_owner_stated CHECK (((written_by = 'ai'::text) OR (certainty = 'stated'::text))),
    CONSTRAINT profile_notes_source_check CHECK (((char_length(source) >= 1) AND (char_length(source) <= 300))),
    CONSTRAINT profile_notes_written_by_check CHECK ((written_by = ANY (ARRAY['owner'::text, 'ai'::text])))
);

--
-- Name: rule_marks; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.rule_marks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    rule_id uuid NOT NULL,
    source text NOT NULL,
    mark text NOT NULL,
    task_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rule_marks_mark_check CHECK ((mark = ANY (ARRAY['helpful'::text, 'harmful'::text]))),
    CONSTRAINT rule_marks_source_check CHECK (((char_length(source) >= 1) AND (char_length(source) <= 200)))
);

--
-- Name: run_usage; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.run_usage (
    run_id uuid NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    agent_id uuid,
    tool text NOT NULL,
    model text,
    method text NOT NULL,
    input_tokens bigint DEFAULT 0 NOT NULL,
    output_tokens bigint DEFAULT 0 NOT NULL,
    cache_read_tokens bigint DEFAULT 0 NOT NULL,
    cache_write_tokens bigint DEFAULT 0 NOT NULL,
    cost_micros bigint,
    started_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT run_usage_cache_read_tokens_check CHECK ((cache_read_tokens >= 0)),
    CONSTRAINT run_usage_cache_write_tokens_check CHECK ((cache_write_tokens >= 0)),
    CONSTRAINT run_usage_cost_micros_check CHECK ((cost_micros >= 0)),
    CONSTRAINT run_usage_input_tokens_check CHECK ((input_tokens >= 0)),
    CONSTRAINT run_usage_method_check CHECK ((method = ANY (ARRAY['subscription'::text, 'api_key'::text]))),
    CONSTRAINT run_usage_model_check CHECK ((char_length(model) <= 120)),
    CONSTRAINT run_usage_output_tokens_check CHECK ((output_tokens >= 0)),
    CONSTRAINT run_usage_tool_check CHECK ((char_length(tool) <= 40))
);

--
-- Name: runners; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.runners (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    device_id uuid NOT NULL,
    accepting boolean DEFAULT true NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sandbox boolean DEFAULT false NOT NULL,
    browser boolean DEFAULT false NOT NULL,
    concurrency smallint,
    engines text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT runners_concurrency_range CHECK (((concurrency >= 1) AND (concurrency <= 8))),
    CONSTRAINT runners_engines_check CHECK ((cardinality(engines) <= 10)),
    CONSTRAINT runners_sandbox_single CHECK (((NOT sandbox) OR (concurrency IS NULL)))
);

--
-- Name: schedules; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.schedules (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    title text NOT NULL,
    agent_id uuid,
    mode text NOT NULL,
    at_minute integer,
    weekdays integer[] DEFAULT '{1,2,3,4,5,6,7}'::integer[] NOT NULL,
    every_hours integer,
    time_zone text NOT NULL,
    instruction text DEFAULT ''::text NOT NULL,
    daily_max integer DEFAULT 3 NOT NULL,
    run_day text,
    day_runs integer DEFAULT 0 NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    next_run_at timestamp with time zone,
    last_run_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    page_id uuid,
    destination text DEFAULT 'task'::text NOT NULL,
    deliver text,
    rules text DEFAULT ''::text NOT NULL,
    trigger text DEFAULT 'time'::text NOT NULL,
    after_id uuid,
    chat_id uuid,
    every_minutes integer,
    mail boolean DEFAULT false NOT NULL,
    run_at timestamp with time zone,
    CONSTRAINT schedules_after_trigger CHECK (((after_id IS NULL) OR ((trigger = 'after'::text) AND (after_id <> id)))),
    CONSTRAINT schedules_at_minute_check CHECK (((at_minute >= 0) AND (at_minute <= 1439))),
    CONSTRAINT schedules_daily_check CHECK (((mode = 'daily'::text) = (at_minute IS NOT NULL))),
    CONSTRAINT schedules_daily_max_check CHECK (((daily_max >= 1) AND (daily_max <= 288))),
    CONSTRAINT schedules_day_runs_check CHECK ((day_runs >= 0)),
    CONSTRAINT schedules_deliver_chat CHECK (((deliver IS NULL) OR (destination = 'chat'::text))),
    CONSTRAINT schedules_deliver_check CHECK ((deliver = ANY (ARRAY['answer'::text, 'file'::text, 'html'::text, 'app_code'::text, 'blog'::text, 'browser'::text, 'code'::text, 'setting'::text]))),
    CONSTRAINT schedules_destination_check CHECK ((destination = ANY (ARRAY['task'::text, 'chat'::text, 'page'::text]))),
    CONSTRAINT schedules_every_hours_check CHECK (((every_hours >= 1) AND (every_hours <= 24))),
    CONSTRAINT schedules_every_minutes_check CHECK (((every_minutes >= 5) AND (every_minutes <= 720))),
    CONSTRAINT schedules_hourly_check CHECK (((mode = 'hourly'::text) = (every_hours IS NOT NULL))),
    CONSTRAINT schedules_mail_chat CHECK (((NOT mail) OR (destination = 'chat'::text))),
    CONSTRAINT schedules_minutely_check CHECK (((mode = 'minutely'::text) = (every_minutes IS NOT NULL))),
    CONSTRAINT schedules_mode_check CHECK ((mode = ANY (ARRAY['daily'::text, 'hourly'::text, 'minutely'::text, 'once'::text]))),
    CONSTRAINT schedules_next_check CHECK (((enabled AND (trigger = 'time'::text)) = (next_run_at IS NOT NULL))),
    CONSTRAINT schedules_once_check CHECK (((mode = 'once'::text) = (run_at IS NOT NULL))),
    CONSTRAINT schedules_page_destination CHECK (((destination = 'page'::text) = (page_id IS NOT NULL))),
    CONSTRAINT schedules_rules_check CHECK ((char_length(rules) <= 2000)),
    CONSTRAINT schedules_run_day_check CHECK ((run_day ~ '^\d{4}-\d{2}-\d{2}$'::text)),
    CONSTRAINT schedules_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 120))),
    CONSTRAINT schedules_trigger_check CHECK ((trigger = ANY (ARRAY['time'::text, 'manual'::text, 'after'::text]))),
    CONSTRAINT schedules_weekdays_check CHECK ((((cardinality(weekdays) >= 1) AND (cardinality(weekdays) <= 7)) AND (weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7])))
);

--
-- Name: skill_drafts; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.skill_drafts (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    request_id uuid NOT NULL,
    action text NOT NULL,
    name text NOT NULL,
    roles text[] DEFAULT '{}'::text[] NOT NULL,
    description text NOT NULL,
    body text,
    source_url text,
    base_hash text,
    note text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    revision integer,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT skill_drafts_action_check CHECK ((action = ANY (ARRAY['write'::text, 'retire'::text]))),
    CONSTRAINT skill_drafts_base_hash_check CHECK ((base_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT skill_drafts_body CHECK (((action = 'write'::text) = (body IS NOT NULL))),
    CONSTRAINT skill_drafts_body_check CHECK (((octet_length(body) >= 1) AND (octet_length(body) <= 98304))),
    CONSTRAINT skill_drafts_decided CHECK (((status = ANY (ARRAY['open'::text, 'piloting'::text])) = (decided_at IS NULL))),
    CONSTRAINT skill_drafts_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 1024))),
    CONSTRAINT skill_drafts_name_check CHECK ((name ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text)),
    CONSTRAINT skill_drafts_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT skill_drafts_revision_check CHECK ((revision > 0)),
    CONSTRAINT skill_drafts_source_url_check CHECK (((source_url ~ '^https?://'::text) AND (char_length(source_url) <= 500))),
    CONSTRAINT skill_drafts_status_check CHECK ((status = ANY (ARRAY['open'::text, 'piloting'::text, 'adopted'::text, 'dismissed'::text])))
);

--
-- Name: skill_revisions; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.skill_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    skill_id uuid NOT NULL,
    revision integer NOT NULL,
    files jsonb NOT NULL,
    hash text NOT NULL,
    based_on text,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT skill_revisions_based_on_check CHECK ((based_on ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT skill_revisions_files_check CHECK ((jsonb_typeof(files) = 'object'::text)),
    CONSTRAINT skill_revisions_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT skill_revisions_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT skill_revisions_revision_check CHECK ((revision > 0))
);

--
-- Name: skill_uses; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.skill_uses (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    skill text NOT NULL,
    source text NOT NULL,
    revision integer,
    hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT skill_uses_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT skill_uses_revision CHECK (((source = 'console'::text) = (revision IS NOT NULL))),
    CONSTRAINT skill_uses_revision_check CHECK ((revision > 0)),
    CONSTRAINT skill_uses_skill_check CHECK ((skill ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text)),
    CONSTRAINT skill_uses_source_check CHECK ((source = ANY (ARRAY['repo'::text, 'console'::text])))
);

--
-- Name: skills; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.skills (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    active_revision integer,
    revisions integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    pilot_revision integer,
    pilot_started_at timestamp with time zone,
    pilot_draft_id uuid,
    CONSTRAINT skills_active_exists CHECK (((active_revision IS NULL) OR (active_revision <= revisions))),
    CONSTRAINT skills_active_revision_check CHECK ((active_revision > 0)),
    CONSTRAINT skills_name_check CHECK ((name ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text)),
    CONSTRAINT skills_pilot CHECK (((pilot_revision IS NULL) = (pilot_started_at IS NULL))),
    CONSTRAINT skills_pilot_revision_check CHECK ((pilot_revision > 0)),
    CONSTRAINT skills_revisions_check CHECK ((revisions >= 0))
);

--
-- Name: sources; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.sources (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    kind text NOT NULL,
    via text NOT NULL,
    url text,
    asked text,
    title text,
    query text,
    tier text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sources_asked_check CHECK (((char_length(asked) >= 1) AND (char_length(asked) <= 2000))),
    CONSTRAINT sources_kind_check CHECK ((kind = ANY (ARRAY['query'::text, 'page'::text]))),
    CONSTRAINT sources_page CHECK (((kind = 'page'::text) = ((url IS NOT NULL) AND (tier IS NOT NULL)))),
    CONSTRAINT sources_query CHECK (((kind = 'query'::text) = (query IS NOT NULL))),
    CONSTRAINT sources_query_check CHECK (((char_length(query) >= 1) AND (char_length(query) <= 200))),
    CONSTRAINT sources_tier_check CHECK ((tier = ANY (ARRAY['official'::text, 'primary'::text, 'press'::text, 'community'::text, 'unknown'::text]))),
    CONSTRAINT sources_title_check CHECK ((char_length(title) <= 300)),
    CONSTRAINT sources_url_check CHECK (((char_length(url) >= 1) AND (char_length(url) <= 2000))),
    CONSTRAINT sources_via_check CHECK ((via ~ '^(read_url|plugin:[a-z0-9-]{1,40})$'::text))
);

--
-- Name: task_events; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.task_events (
    id bigint NOT NULL,
    task_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    kind text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    tokens integer DEFAULT 0 NOT NULL,
    CONSTRAINT task_events_kind_check CHECK ((kind = ANY (ARRAY['read'::text, 'write'::text, 'result'::text, 'error'::text]))),
    CONSTRAINT task_events_tokens_check CHECK ((tokens >= 0))
);

--
-- Name: task_events_id_seq; Type: SEQUENCE; Schema: task; Owner: -
--

CREATE SEQUENCE task.task_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: task_events_id_seq; Type: SEQUENCE OWNED BY; Schema: task; Owner: -
--

ALTER SEQUENCE task.task_events_id_seq OWNED BY task.task_events.id;

--
-- Name: task_runs; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.task_runs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    seq integer NOT NULL,
    runner_id uuid NOT NULL,
    agent_id uuid,
    agent_revision integer,
    skill text,
    skill_source text,
    skill_revision integer,
    skill_hash text,
    runner_build text,
    cli_version text,
    model text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    prompt_source text,
    prompt_revision integer,
    prompt_hash text,
    lineage text,
    cli_session text,
    resumed boolean,
    CONSTRAINT task_runs_agent_revision_check CHECK ((agent_revision > 0)),
    CONSTRAINT task_runs_cli_session_check CHECK (((char_length(cli_session) >= 1) AND (char_length(cli_session) <= 120))),
    CONSTRAINT task_runs_cli_version_check CHECK ((char_length(cli_version) <= 80)),
    CONSTRAINT task_runs_lineage_check CHECK (((char_length(lineage) >= 1) AND (char_length(lineage) <= 120))),
    CONSTRAINT task_runs_model_check CHECK ((char_length(model) <= 120)),
    CONSTRAINT task_runs_prompt_hash_check CHECK ((prompt_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT task_runs_prompt_revision_check CHECK ((prompt_revision > 0)),
    CONSTRAINT task_runs_prompt_source_check CHECK ((prompt_source = ANY (ARRAY['repo'::text, 'console'::text]))),
    CONSTRAINT task_runs_prompt_whole CHECK (((prompt_source IS NULL) = (prompt_hash IS NULL))),
    CONSTRAINT task_runs_runner_build_check CHECK ((char_length(runner_build) <= 80)),
    CONSTRAINT task_runs_seq_check CHECK ((seq > 0)),
    CONSTRAINT task_runs_skill_hash_check CHECK ((skill_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT task_runs_skill_revision_check CHECK ((skill_revision > 0)),
    CONSTRAINT task_runs_skill_source_check CHECK ((skill_source = ANY (ARRAY['repo'::text, 'console'::text]))),
    CONSTRAINT task_runs_skill_whole CHECK (((skill IS NULL) = (skill_hash IS NULL)))
);

--
-- Name: tasks; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.tasks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    agent_id uuid,
    kind text NOT NULL,
    title text NOT NULL,
    instruction text DEFAULT ''::text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    result jsonb,
    target_kind text,
    target_id uuid,
    base_version integer,
    status text DEFAULT 'queued'::text NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    lease_until timestamp with time zone,
    leased_by uuid,
    attempts integer DEFAULT 0 NOT NULL,
    request_id text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    parent_id uuid,
    depth integer DEFAULT 0 NOT NULL,
    wait_reason text,
    rounds integer DEFAULT 0 NOT NULL,
    wait_until timestamp with time zone,
    deleted_at timestamp with time zone,
    CONSTRAINT tasks_depth_check CHECK (((depth >= 0) AND (depth <= 3))),
    CONSTRAINT tasks_rounds_check CHECK (((rounds >= 0) AND (rounds <= 3))),
    CONSTRAINT tasks_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT tasks_trash_finished CHECK (((deleted_at IS NULL) OR (status = ANY (ARRAY['done'::text, 'failed'::text, 'cancelled'::text])))),
    CONSTRAINT tasks_wait_reason_check CHECK ((wait_reason = ANY (ARRAY['approval'::text, 'subtasks'::text, 'lead'::text]))),
    CONSTRAINT tasks_wait_until_subtasks CHECK (((wait_until IS NULL) OR ((status = 'waiting'::text) AND (wait_reason = 'subtasks'::text)))),
    CONSTRAINT tasks_waiting_reason_check CHECK (((status = 'waiting'::text) = (wait_reason IS NOT NULL)))
);

--
-- Name: verdicts; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.verdicts (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    kind text NOT NULL,
    target text NOT NULL,
    round integer NOT NULL,
    verdict text NOT NULL,
    score real,
    low integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT verdicts_kind_check CHECK ((kind = ANY (ARRAY['review'::text, 'inspect'::text]))),
    CONSTRAINT verdicts_low_check CHECK (((low >= 1) AND (low <= 5))),
    CONSTRAINT verdicts_round_check CHECK ((round >= 1)),
    CONSTRAINT verdicts_score_check CHECK (((score >= (1)::double precision) AND (score <= (5)::double precision))),
    CONSTRAINT verdicts_target_check CHECK (((char_length(target) >= 1) AND (char_length(target) <= 200))),
    CONSTRAINT verdicts_verdict_check CHECK ((verdict = ANY (ARRAY['pass'::text, 'fix'::text, 'reject'::text, 'unknown'::text])))
);

--
-- Name: categories; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.categories (
    node_id uuid NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    color text,
    description text,
    origin text NOT NULL,
    pinned boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    CONSTRAINT categories_origin_check CHECK ((origin = ANY (ARRAY['ai'::text, 'human'::text])))
);

--
-- Name: COLUMN categories.description; Type: COMMENT; Schema: vault; Owner: -
--

COMMENT ON COLUMN vault.categories.description IS '분류 기준. AI 정리 스킬이 읽고 새 wiki를 어디에 둘지 제안한다';

--
-- Name: change_ops; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.change_ops (
    change_set_id uuid NOT NULL,
    seq integer NOT NULL,
    op text NOT NULL,
    target_kind text NOT NULL,
    target_id uuid,
    base_version integer,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    verdict text,
    rule text,
    status text NOT NULL,
    reason text,
    decided_at timestamp with time zone,
    decided_by uuid,
    CONSTRAINT change_ops_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text, 'waiting'::text, 'approved'::text, 'declined'::text, 'rejected'::text, 'superseded'::text]))),
    CONSTRAINT change_ops_target_kind_check CHECK ((target_kind = ANY (ARRAY['session'::text, 'wiki'::text, 'category'::text, 'edge'::text]))),
    CONSTRAINT change_ops_verdict_check CHECK ((verdict = ANY (ARRAY['merge'::text, 'review'::text, 'reject'::text])))
);

--
-- Name: change_sets; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.change_sets (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    actor_type text NOT NULL,
    actor_id uuid,
    job_id uuid,
    message text DEFAULT ''::text NOT NULL,
    op_count integer DEFAULT 0 NOT NULL,
    reverted_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    closed_at timestamp with time zone,
    CONSTRAINT change_sets_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'device'::text, 'ai'::text, 'system'::text]))),
    CONSTRAINT change_sets_kind_check CHECK ((kind = ANY (ARRAY['tidy'::text, 'reorg'::text, 'human'::text, 'revert'::text, 'system'::text]))),
    CONSTRAINT change_sets_status_check CHECK ((status = ANY (ARRAY['open'::text, 'review'::text, 'done'::text])))
);

--
-- Name: changes; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.changes (
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    id bigint NOT NULL,
    space_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    actor_type text NOT NULL,
    actor_id uuid,
    domain text NOT NULL,
    entity text NOT NULL,
    entity_id uuid NOT NULL,
    op text NOT NULL,
    before jsonb,
    after jsonb,
    undone_by uuid,
    CONSTRAINT changes_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'device'::text, 'ai'::text, 'system'::text]))),
    CONSTRAINT changes_domain_check CHECK ((domain = ANY (ARRAY['app'::text, 'vault'::text, 'blog'::text, 'work'::text]))),
    CONSTRAINT changes_op_check CHECK ((op = ANY (ARRAY['insert'::text, 'update'::text, 'delete'::text, 'restore'::text])))
);

--
-- Name: COLUMN changes.batch_id; Type: COMMENT; Schema: vault; Owner: -
--

COMMENT ON COLUMN vault.changes.batch_id IS '변경 묶음(vault.change_sets.id). 되돌리기 단위';

--
-- Name: changes_id_seq; Type: SEQUENCE; Schema: vault; Owner: -
--

ALTER TABLE vault.changes ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME vault.changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: edge_kinds; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.edge_kinds (
    name text NOT NULL,
    directed boolean NOT NULL,
    ai_creatable boolean NOT NULL,
    description text
);

--
-- Name: edges; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.edges (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    src uuid NOT NULL,
    dst uuid NOT NULL,
    kind text NOT NULL,
    weight real,
    origin text NOT NULL,
    pinned boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    actor_type text,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by_type text,
    CONSTRAINT edges_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'device'::text, 'ai'::text, 'system'::text]))),
    CONSTRAINT edges_check CHECK ((src <> dst)),
    CONSTRAINT edges_deleted_by_type_check CHECK ((deleted_by_type = ANY (ARRAY['user'::text, 'device'::text, 'ai'::text, 'system'::text]))),
    CONSTRAINT edges_origin_check CHECK ((origin = ANY (ARRAY['ai'::text, 'human'::text])))
);

--
-- Name: graph_views; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.graph_views (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    audience text NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    built_at timestamp with time zone,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT graph_views_audience_check CHECK ((audience = ANY (ARRAY['public'::text, 'owner'::text])))
);

--
-- Name: COLUMN graph_views.audience; Type: COMMENT; Schema: vault; Owner: -
--

COMMENT ON COLUMN vault.graph_views.audience IS 'public: 방문자에게 보일 수 있는 보기, owner: 주인만';

--
-- Name: node_kinds; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.node_kinds (
    name text NOT NULL,
    description text
);

--
-- Name: node_layout; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.node_layout (
    view_id uuid NOT NULL,
    node_id uuid NOT NULL,
    x real NOT NULL,
    y real NOT NULL,
    pinned boolean DEFAULT false NOT NULL
);

--
-- Name: nodes; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.nodes (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    purge_after timestamp with time zone
);

--
-- Name: project_rules; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.project_rules (
    space_id uuid NOT NULL,
    project text NOT NULL,
    default_visibility text DEFAULT 'private'::text NOT NULL,
    collect boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT project_rules_default_visibility_check CHECK ((default_visibility = ANY (ARRAY['private'::text, 'public'::text])))
);

--
-- Name: review_rules; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.review_rules (
    space_id uuid NOT NULL,
    key text NOT NULL,
    action text NOT NULL,
    value integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT review_rules_action_check CHECK ((action = ANY (ARRAY['merge'::text, 'review'::text, 'reject'::text])))
);

--
-- Name: run_memos; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.run_memos (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    session_id uuid NOT NULL,
    transcript_seq integer NOT NULL,
    lineage text NOT NULL,
    task_id uuid NOT NULL,
    run_seq integer NOT NULL,
    agent_id uuid,
    agent_name text NOT NULL,
    task_title text NOT NULL,
    memo text NOT NULL,
    written_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT run_memos_agent_name_check CHECK (((char_length(agent_name) >= 1) AND (char_length(agent_name) <= 80))),
    CONSTRAINT run_memos_lineage_check CHECK (((char_length(lineage) >= 1) AND (char_length(lineage) <= 120))),
    CONSTRAINT run_memos_memo_check CHECK (((char_length(memo) >= 1) AND (char_length(memo) <= 4000))),
    CONSTRAINT run_memos_run_seq_check CHECK ((run_seq > 0)),
    CONSTRAINT run_memos_task_title_check CHECK (((char_length(task_title) >= 1) AND (char_length(task_title) <= 200))),
    CONSTRAINT run_memos_transcript_seq_check CHECK ((transcript_seq > 0)),
    CONSTRAINT run_memos_written_by_check CHECK ((written_by = ANY (ARRAY['ai'::text, 'runner'::text])))
);

--
-- Name: session_revisions; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.session_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    session_id uuid NOT NULL,
    seq integer NOT NULL,
    kind text NOT NULL,
    parent_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    base_revision_id uuid,
    body_md text NOT NULL,
    sections jsonb NOT NULL,
    sections_schema integer DEFAULT 1 NOT NULL,
    section_hashes jsonb NOT NULL,
    content_hash text NOT NULL,
    redactions jsonb,
    actor_type text NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT session_revisions_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'device'::text, 'ai'::text, 'system'::text]))),
    CONSTRAINT session_revisions_kind_check CHECK ((kind = ANY (ARRAY['origin'::text, 'human'::text, 'merge'::text])))
);

--
-- Name: session_transcripts; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.session_transcripts (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    session_id uuid NOT NULL,
    seq integer NOT NULL,
    text text NOT NULL,
    content_hash text NOT NULL,
    redactions jsonb,
    actor_type text NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT session_transcripts_actor_type_check CHECK ((actor_type = ANY (ARRAY['device'::text, 'system'::text]))),
    CONSTRAINT session_transcripts_text_check CHECK (((char_length(text) >= 1) AND (char_length(text) <= 1000000)))
);

--
-- Name: sessions; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.sessions (
    node_id uuid NOT NULL,
    space_id uuid NOT NULL,
    device_id uuid NOT NULL,
    tool text NOT NULL,
    source_session_id text NOT NULL,
    project text,
    visibility text DEFAULT 'private'::text NOT NULL,
    head_revision_id uuid,
    version integer DEFAULT 1 NOT NULL,
    pinned_sections text[] DEFAULT '{}'::text[] NOT NULL,
    head_title text,
    head_text text,
    revision_count integer DEFAULT 0 NOT NULL,
    started_at timestamp with time zone,
    last_revision_at timestamp with time zone,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    wiki_id uuid,
    tidy_requested_seq integer DEFAULT 0 NOT NULL,
    transcript_count integer DEFAULT 0 NOT NULL,
    noted_seq integer DEFAULT 0 NOT NULL,
    settled_seq integer DEFAULT 0 NOT NULL,
    CONSTRAINT sessions_settled_seq_check CHECK ((settled_seq >= 0)),
    CONSTRAINT sessions_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'public'::text])))
);

--
-- Name: stale_wikis; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.stale_wikis (
    wiki_id uuid NOT NULL,
    space_id uuid NOT NULL,
    score real NOT NULL,
    noticed_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: tidy_settings; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.tidy_settings (
    space_id uuid NOT NULL,
    auto_tidy boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cadence text DEFAULT 'daily'::text NOT NULL,
    daily_at timestamp with time zone,
    CONSTRAINT tidy_settings_cadence_check CHECK ((cadence = ANY (ARRAY['save'::text, 'daily'::text])))
);

--
-- Name: wiki_revisions; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.wiki_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    wiki_id uuid NOT NULL,
    seq integer NOT NULL,
    kind text NOT NULL,
    base_revision_id uuid,
    change_set_id uuid,
    body_md text NOT NULL,
    sections jsonb NOT NULL,
    section_hashes jsonb NOT NULL,
    content_hash text NOT NULL,
    actor_type text NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wiki_revisions_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'device'::text, 'ai'::text, 'system'::text]))),
    CONSTRAINT wiki_revisions_kind_check CHECK ((kind = ANY (ARRAY['ai'::text, 'human'::text, 'merge'::text])))
);

--
-- Name: wikis; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.wikis (
    node_id uuid NOT NULL,
    space_id uuid NOT NULL,
    category_id uuid,
    title text NOT NULL,
    slug text NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    origin text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    head_revision_id uuid,
    pinned_sections text[] DEFAULT '{}'::text[] NOT NULL,
    head_text text,
    revision_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT wikis_origin_check CHECK ((origin = ANY (ARRAY['ai'::text, 'human'::text]))),
    CONSTRAINT wikis_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'public'::text])))
);

--
-- Name: basket_items; Type: TABLE; Schema: work; Owner: -
--

CREATE TABLE work.basket_items (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    basket_id uuid NOT NULL,
    kind text NOT NULL,
    ref_id uuid,
    blob_hash text,
    url text,
    title text,
    note text,
    sort integer DEFAULT 0 NOT NULL,
    actor_type text NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT basket_items_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'device'::text, 'ai'::text, 'system'::text]))),
    CONSTRAINT basket_items_check CHECK ((((kind = 'session'::text) AND (ref_id IS NOT NULL)) OR ((kind = ANY (ARRAY['photo'::text, 'file'::text])) AND (blob_hash IS NOT NULL)) OR ((kind = 'link'::text) AND (url IS NOT NULL)) OR ((kind = 'note'::text) AND (note IS NOT NULL)))),
    CONSTRAINT basket_items_kind_check CHECK ((kind = ANY (ARRAY['session'::text, 'photo'::text, 'file'::text, 'link'::text, 'note'::text])))
);

--
-- Name: baskets; Type: TABLE; Schema: work; Owner: -
--

CREATE TABLE work.baskets (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text DEFAULT '글감 상자'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone
);

--
-- Name: task_events id; Type: DEFAULT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.task_events ALTER COLUMN id SET DEFAULT nextval('task.task_events_id_seq'::regclass);

--
-- Name: device_tokens device_tokens_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.device_tokens
    ADD CONSTRAINT device_tokens_pkey PRIMARY KEY (id);

--
-- Name: device_tokens device_tokens_token_hash_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.device_tokens
    ADD CONSTRAINT device_tokens_token_hash_key UNIQUE (token_hash);

--
-- Name: devices devices_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);

--
-- Name: login_links login_links_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.login_links
    ADD CONSTRAINT login_links_pkey PRIMARY KEY (method, subject);

--
-- Name: oauth_clients oauth_clients_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_clients
    ADD CONSTRAINT oauth_clients_pkey PRIMARY KEY (client_id);

--
-- Name: oauth_codes oauth_codes_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_codes
    ADD CONSTRAINT oauth_codes_pkey PRIMARY KEY (code_hash);

--
-- Name: oauth_tokens oauth_tokens_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_tokens
    ADD CONSTRAINT oauth_tokens_pkey PRIMARY KEY (id);

--
-- Name: oauth_tokens oauth_tokens_token_hash_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_tokens
    ADD CONSTRAINT oauth_tokens_token_hash_key UNIQUE (token_hash);

--
-- Name: settings settings_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (space_id, key);

--
-- Name: space_members space_members_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.space_members
    ADD CONSTRAINT space_members_pkey PRIMARY KEY (space_id, user_id);

--
-- Name: spaces spaces_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.spaces
    ADD CONSTRAINT spaces_pkey PRIMARY KEY (id);

--
-- Name: spaces spaces_slug_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.spaces
    ADD CONSTRAINT spaces_slug_key UNIQUE (slug);

--
-- Name: users users_login_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.users
    ADD CONSTRAINT users_login_key UNIQUE (login);

--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

--
-- Name: web_sessions web_sessions_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.web_sessions
    ADD CONSTRAINT web_sessions_pkey PRIMARY KEY (id);

--
-- Name: web_sessions web_sessions_token_hash_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.web_sessions
    ADD CONSTRAINT web_sessions_token_hash_key UNIQUE (token_hash);

--
-- Name: app_code_versions app_code_versions_pkey; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.app_code_versions
    ADD CONSTRAINT app_code_versions_pkey PRIMARY KEY (id);

--
-- Name: app_code_versions app_code_versions_run; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.app_code_versions
    ADD CONSTRAINT app_code_versions_run UNIQUE (app_id, run_id);

--
-- Name: app_code_versions app_code_versions_seq; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.app_code_versions
    ADD CONSTRAINT app_code_versions_seq UNIQUE (app_id, seq);

--
-- Name: apps apps_domain_key; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.apps
    ADD CONSTRAINT apps_domain_key UNIQUE (domain);

--
-- Name: apps apps_pkey; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.apps
    ADD CONSTRAINT apps_pkey PRIMARY KEY (id);

--
-- Name: apps apps_space_id_slug_key; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.apps
    ADD CONSTRAINT apps_space_id_slug_key UNIQUE (space_id, slug);

--
-- Name: page_revisions page_revisions_pkey; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.page_revisions
    ADD CONSTRAINT page_revisions_pkey PRIMARY KEY (id);

--
-- Name: page_revisions page_revisions_run; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.page_revisions
    ADD CONSTRAINT page_revisions_run UNIQUE (page_id, run_id);

--
-- Name: page_revisions page_revisions_seq; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.page_revisions
    ADD CONSTRAINT page_revisions_seq UNIQUE (page_id, seq);

--
-- Name: pages pages_name_unique; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.pages
    ADD CONSTRAINT pages_name_unique UNIQUE (space_id, name);

--
-- Name: pages pages_pkey; Type: CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.pages
    ADD CONSTRAINT pages_pkey PRIMARY KEY (id);

--
-- Name: account_sessions account_sessions_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.account_sessions
    ADD CONSTRAINT account_sessions_pkey PRIMARY KEY (id);

--
-- Name: account_sessions account_sessions_token_hash_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.account_sessions
    ADD CONSTRAINT account_sessions_token_hash_key UNIQUE (token_hash);

--
-- Name: accounts accounts_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);

--
-- Name: app_function_calls app_function_calls_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_function_calls
    ADD CONSTRAINT app_function_calls_pkey PRIMARY KEY (id);

--
-- Name: app_functions app_functions_app_id_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_functions
    ADD CONSTRAINT app_functions_app_id_key UNIQUE (app_id);

--
-- Name: app_functions app_functions_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_functions
    ADD CONSTRAINT app_functions_pkey PRIMARY KEY (id);

--
-- Name: app_row_tasks app_row_tasks_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_row_tasks
    ADD CONSTRAINT app_row_tasks_pkey PRIMARY KEY (row_id);

--
-- Name: app_secrets app_secrets_app_id_name_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_secrets
    ADD CONSTRAINT app_secrets_app_id_name_key UNIQUE (app_id, name);

--
-- Name: app_secrets app_secrets_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_secrets
    ADD CONSTRAINT app_secrets_pkey PRIMARY KEY (id);

--
-- Name: app_table_marks app_table_marks_app_id_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_table_marks
    ADD CONSTRAINT app_table_marks_app_id_key UNIQUE (app_id);

--
-- Name: app_table_marks app_table_marks_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_table_marks
    ADD CONSTRAINT app_table_marks_pkey PRIMARY KEY (id);

--
-- Name: app_tables app_tables_app_id_name_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_tables
    ADD CONSTRAINT app_tables_app_id_name_key UNIQUE (app_id, name);

--
-- Name: app_tables app_tables_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_tables
    ADD CONSTRAINT app_tables_pkey PRIMARY KEY (id);

--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);

--
-- Name: comments comments_request_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.comments
    ADD CONSTRAINT comments_request_key UNIQUE (member_id, request_id);

--
-- Name: decisions decisions_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.decisions
    ADD CONSTRAINT decisions_pkey PRIMARY KEY (id);

--
-- Name: members members_nickname_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.members
    ADD CONSTRAINT members_nickname_key UNIQUE (app_id, nickname_key);

--
-- Name: members members_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.members
    ADD CONSTRAINT members_pkey PRIMARY KEY (id);

--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.reports
    ADD CONSTRAINT reports_pkey PRIMARY KEY (id);

--
-- Name: terms terms_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.terms
    ADD CONSTRAINT terms_pkey PRIMARY KEY (id);

--
-- Name: terms terms_version_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.terms
    ADD CONSTRAINT terms_version_key UNIQUE (app_id, kind, version);

--
-- Name: topic_revisions topic_revisions_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.topic_revisions
    ADD CONSTRAINT topic_revisions_pkey PRIMARY KEY (id);

--
-- Name: topic_revisions topic_revisions_seq; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.topic_revisions
    ADD CONSTRAINT topic_revisions_seq UNIQUE (topic_id, seq);

--
-- Name: topics topics_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.topics
    ADD CONSTRAINT topics_pkey PRIMARY KEY (id);

--
-- Name: topics topics_request_key; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.topics
    ADD CONSTRAINT topics_request_key UNIQUE (member_id, request_id);

--
-- Name: tool_text_revisions tool_text_revisions_number; Type: CONSTRAINT; Schema: mcp; Owner: -
--

ALTER TABLE ONLY mcp.tool_text_revisions
    ADD CONSTRAINT tool_text_revisions_number UNIQUE (tool_text_id, revision);

--
-- Name: tool_text_revisions tool_text_revisions_pkey; Type: CONSTRAINT; Schema: mcp; Owner: -
--

ALTER TABLE ONLY mcp.tool_text_revisions
    ADD CONSTRAINT tool_text_revisions_pkey PRIMARY KEY (id);

--
-- Name: tool_texts tool_texts_pkey; Type: CONSTRAINT; Schema: mcp; Owner: -
--

ALTER TABLE ONLY mcp.tool_texts
    ADD CONSTRAINT tool_texts_pkey PRIMARY KEY (id);

--
-- Name: tool_texts tool_texts_space_tool; Type: CONSTRAINT; Schema: mcp; Owner: -
--

ALTER TABLE ONLY mcp.tool_texts
    ADD CONSTRAINT tool_texts_space_tool UNIQUE (space_id, tool);

--
-- Name: blobs blobs_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.blobs
    ADD CONSTRAINT blobs_pkey PRIMARY KEY (hash);

--
-- Name: idempotency idempotency_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.idempotency
    ADD CONSTRAINT idempotency_pkey PRIMARY KEY (device_id, request_id);

--
-- Name: notice_settings notice_settings_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.notice_settings
    ADD CONSTRAINT notice_settings_pkey PRIMARY KEY (space_id);

--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

--
-- Name: outbox outbox_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.outbox
    ADD CONSTRAINT outbox_pkey PRIMARY KEY (id);

--
-- Name: plugin_settings plugin_settings_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.plugin_settings
    ADD CONSTRAINT plugin_settings_pkey PRIMARY KEY (plugin, key);

--
-- Name: plugins plugins_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.plugins
    ADD CONSTRAINT plugins_pkey PRIMARY KEY (name);

--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);

--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);

--
-- Name: security_events security_events_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.security_events
    ADD CONSTRAINT security_events_pkey PRIMARY KEY (id);

--
-- Name: agent_revisions agent_revisions_number; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.agent_revisions
    ADD CONSTRAINT agent_revisions_number UNIQUE (agent_id, revision);

--
-- Name: agent_revisions agent_revisions_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.agent_revisions
    ADD CONSTRAINT agent_revisions_pkey PRIMARY KEY (id);

--
-- Name: agents agents_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.agents
    ADD CONSTRAINT agents_pkey PRIMARY KEY (id);

--
-- Name: ai_logins ai_logins_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.ai_logins
    ADD CONSTRAINT ai_logins_pkey PRIMARY KEY (id);

--
-- Name: ai_logins ai_logins_space_id_tool_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.ai_logins
    ADD CONSTRAINT ai_logins_space_id_tool_key UNIQUE (space_id, tool);

--
-- Name: ai_prices ai_prices_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.ai_prices
    ADD CONSTRAINT ai_prices_pkey PRIMARY KEY (id);

--
-- Name: ai_prices ai_prices_space_id_tool_model_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.ai_prices
    ADD CONSTRAINT ai_prices_space_id_tool_model_key UNIQUE (space_id, tool, model);

--
-- Name: api_calls api_calls_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_calls
    ADD CONSTRAINT api_calls_pkey PRIMARY KEY (id);

--
-- Name: api_calls api_calls_request_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_calls
    ADD CONSTRAINT api_calls_request_key UNIQUE (space_id, request_id);

--
-- Name: api_connectors api_connectors_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_connectors
    ADD CONSTRAINT api_connectors_pkey PRIMARY KEY (id);

--
-- Name: api_connectors api_connectors_space_id_name_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_connectors
    ADD CONSTRAINT api_connectors_space_id_name_key UNIQUE (space_id, name);

--
-- Name: approvals approvals_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.approvals
    ADD CONSTRAINT approvals_pkey PRIMARY KEY (id);

--
-- Name: chat_updates chat_updates_n_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chat_updates
    ADD CONSTRAINT chat_updates_n_key UNIQUE (n);

--
-- Name: chat_updates chat_updates_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chat_updates
    ADD CONSTRAINT chat_updates_pkey PRIMARY KEY (id);

--
-- Name: chats chats_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chats
    ADD CONSTRAINT chats_pkey PRIMARY KEY (id);

--
-- Name: chats chats_request; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chats
    ADD CONSTRAINT chats_request UNIQUE (space_id, request_id);

--
-- Name: external_tools external_tools_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.external_tools
    ADD CONSTRAINT external_tools_pkey PRIMARY KEY (id);

--
-- Name: external_tools external_tools_space_id_name_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.external_tools
    ADD CONSTRAINT external_tools_space_id_name_key UNIQUE (space_id, name);

--
-- Name: golden_tasks golden_tasks_once; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.golden_tasks
    ADD CONSTRAINT golden_tasks_once UNIQUE (space_id, source_task_id);

--
-- Name: golden_tasks golden_tasks_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.golden_tasks
    ADD CONSTRAINT golden_tasks_pkey PRIMARY KEY (id);

--
-- Name: learned_rules learned_rules_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.learned_rules
    ADD CONSTRAINT learned_rules_pkey PRIMARY KEY (id);

--
-- Name: learned_rules learned_rules_seq; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.learned_rules
    ADD CONSTRAINT learned_rules_seq UNIQUE (space_id, seq);

--
-- Name: output_shares output_shares_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.output_shares
    ADD CONSTRAINT output_shares_pkey PRIMARY KEY (id);

--
-- Name: outputs outputs_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outputs
    ADD CONSTRAINT outputs_pkey PRIMARY KEY (id);

--
-- Name: outputs outputs_run_name; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outputs
    ADD CONSTRAINT outputs_run_name UNIQUE (run_id, name);

--
-- Name: plan_usage plan_usage_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.plan_usage
    ADD CONSTRAINT plan_usage_pkey PRIMARY KEY (space_id, tool, period);

--
-- Name: profile_notes profile_notes_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.profile_notes
    ADD CONSTRAINT profile_notes_pkey PRIMARY KEY (id);

--
-- Name: rule_marks rule_marks_once; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.rule_marks
    ADD CONSTRAINT rule_marks_once UNIQUE (rule_id, source);

--
-- Name: rule_marks rule_marks_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.rule_marks
    ADD CONSTRAINT rule_marks_pkey PRIMARY KEY (id);

--
-- Name: run_usage run_usage_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.run_usage
    ADD CONSTRAINT run_usage_pkey PRIMARY KEY (run_id);

--
-- Name: runners runners_device_id_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.runners
    ADD CONSTRAINT runners_device_id_key UNIQUE (device_id);

--
-- Name: runners runners_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.runners
    ADD CONSTRAINT runners_pkey PRIMARY KEY (id);

--
-- Name: schedules schedules_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.schedules
    ADD CONSTRAINT schedules_pkey PRIMARY KEY (id);

--
-- Name: skill_drafts skill_drafts_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_drafts
    ADD CONSTRAINT skill_drafts_pkey PRIMARY KEY (id);

--
-- Name: skill_drafts skill_drafts_request; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_drafts
    ADD CONSTRAINT skill_drafts_request UNIQUE (task_id, request_id);

--
-- Name: skill_revisions skill_revisions_number; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_revisions
    ADD CONSTRAINT skill_revisions_number UNIQUE (skill_id, revision);

--
-- Name: skill_revisions skill_revisions_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_revisions
    ADD CONSTRAINT skill_revisions_pkey PRIMARY KEY (id);

--
-- Name: skill_uses skill_uses_once; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_uses
    ADD CONSTRAINT skill_uses_once UNIQUE (task_id, skill);

--
-- Name: skill_uses skill_uses_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_uses
    ADD CONSTRAINT skill_uses_pkey PRIMARY KEY (id);

--
-- Name: skills skills_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skills
    ADD CONSTRAINT skills_pkey PRIMARY KEY (id);

--
-- Name: skills skills_space_name; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skills
    ADD CONSTRAINT skills_space_name UNIQUE (space_id, name);

--
-- Name: sources sources_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.sources
    ADD CONSTRAINT sources_pkey PRIMARY KEY (id);

--
-- Name: task_events task_events_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.task_events
    ADD CONSTRAINT task_events_pkey PRIMARY KEY (id);

--
-- Name: task_runs task_runs_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.task_runs
    ADD CONSTRAINT task_runs_pkey PRIMARY KEY (id);

--
-- Name: task_runs task_runs_seq; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.task_runs
    ADD CONSTRAINT task_runs_seq UNIQUE (task_id, seq);

--
-- Name: tasks tasks_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (id);

--
-- Name: tasks tasks_space_id_request_id_key; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.tasks
    ADD CONSTRAINT tasks_space_id_request_id_key UNIQUE (space_id, request_id);

--
-- Name: verdicts verdicts_once; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.verdicts
    ADD CONSTRAINT verdicts_once UNIQUE (task_id, agent_id);

--
-- Name: verdicts verdicts_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.verdicts
    ADD CONSTRAINT verdicts_pkey PRIMARY KEY (id);

--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (node_id);

--
-- Name: categories categories_space_id_slug_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.categories
    ADD CONSTRAINT categories_space_id_slug_key UNIQUE (space_id, slug);

--
-- Name: change_ops change_ops_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.change_ops
    ADD CONSTRAINT change_ops_pkey PRIMARY KEY (change_set_id, seq);

--
-- Name: change_sets change_sets_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.change_sets
    ADD CONSTRAINT change_sets_pkey PRIMARY KEY (id);

--
-- Name: changes changes_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.changes
    ADD CONSTRAINT changes_pkey PRIMARY KEY (created_at, id);

--
-- Name: edge_kinds edge_kinds_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.edge_kinds
    ADD CONSTRAINT edge_kinds_pkey PRIMARY KEY (name);

--
-- Name: edges edges_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.edges
    ADD CONSTRAINT edges_pkey PRIMARY KEY (id);

--
-- Name: edges edges_src_dst_kind_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.edges
    ADD CONSTRAINT edges_src_dst_kind_key UNIQUE (src, dst, kind);

--
-- Name: graph_views graph_views_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.graph_views
    ADD CONSTRAINT graph_views_pkey PRIMARY KEY (id);

--
-- Name: graph_views graph_views_space_id_name_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.graph_views
    ADD CONSTRAINT graph_views_space_id_name_key UNIQUE (space_id, name);

--
-- Name: node_kinds node_kinds_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.node_kinds
    ADD CONSTRAINT node_kinds_pkey PRIMARY KEY (name);

--
-- Name: node_layout node_layout_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.node_layout
    ADD CONSTRAINT node_layout_pkey PRIMARY KEY (view_id, node_id);

--
-- Name: nodes nodes_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.nodes
    ADD CONSTRAINT nodes_pkey PRIMARY KEY (id);

--
-- Name: project_rules project_rules_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.project_rules
    ADD CONSTRAINT project_rules_pkey PRIMARY KEY (space_id, project);

--
-- Name: review_rules review_rules_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.review_rules
    ADD CONSTRAINT review_rules_pkey PRIMARY KEY (space_id, key);

--
-- Name: run_memos run_memos_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.run_memos
    ADD CONSTRAINT run_memos_pkey PRIMARY KEY (id);

--
-- Name: run_memos run_memos_session_id_transcript_seq_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.run_memos
    ADD CONSTRAINT run_memos_session_id_transcript_seq_key UNIQUE (session_id, transcript_seq);

--
-- Name: run_memos run_memos_task_id_run_seq_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.run_memos
    ADD CONSTRAINT run_memos_task_id_run_seq_key UNIQUE (task_id, run_seq);

--
-- Name: session_revisions session_revisions_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_revisions
    ADD CONSTRAINT session_revisions_pkey PRIMARY KEY (id);

--
-- Name: session_revisions session_revisions_session_id_content_hash_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_revisions
    ADD CONSTRAINT session_revisions_session_id_content_hash_key UNIQUE (session_id, content_hash);

--
-- Name: session_revisions session_revisions_session_id_seq_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_revisions
    ADD CONSTRAINT session_revisions_session_id_seq_key UNIQUE (session_id, seq);

--
-- Name: session_transcripts session_transcripts_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_transcripts
    ADD CONSTRAINT session_transcripts_pkey PRIMARY KEY (id);

--
-- Name: session_transcripts session_transcripts_session_id_content_hash_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_transcripts
    ADD CONSTRAINT session_transcripts_session_id_content_hash_key UNIQUE (session_id, content_hash);

--
-- Name: session_transcripts session_transcripts_session_id_seq_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_transcripts
    ADD CONSTRAINT session_transcripts_session_id_seq_key UNIQUE (session_id, seq);

--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (node_id);

--
-- Name: sessions sessions_space_id_device_id_tool_source_session_id_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.sessions
    ADD CONSTRAINT sessions_space_id_device_id_tool_source_session_id_key UNIQUE (space_id, device_id, tool, source_session_id);

--
-- Name: stale_wikis stale_wikis_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.stale_wikis
    ADD CONSTRAINT stale_wikis_pkey PRIMARY KEY (wiki_id);

--
-- Name: tidy_settings tidy_settings_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.tidy_settings
    ADD CONSTRAINT tidy_settings_pkey PRIMARY KEY (space_id);

--
-- Name: wiki_revisions wiki_revisions_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_revisions
    ADD CONSTRAINT wiki_revisions_pkey PRIMARY KEY (id);

--
-- Name: wiki_revisions wiki_revisions_wiki_id_seq_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_revisions
    ADD CONSTRAINT wiki_revisions_wiki_id_seq_key UNIQUE (wiki_id, seq);

--
-- Name: wikis wikis_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wikis
    ADD CONSTRAINT wikis_pkey PRIMARY KEY (node_id);

--
-- Name: wikis wikis_space_id_slug_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wikis
    ADD CONSTRAINT wikis_space_id_slug_key UNIQUE (space_id, slug);

--
-- Name: basket_items basket_items_pkey; Type: CONSTRAINT; Schema: work; Owner: -
--

ALTER TABLE ONLY work.basket_items
    ADD CONSTRAINT basket_items_pkey PRIMARY KEY (id);

--
-- Name: baskets baskets_pkey; Type: CONSTRAINT; Schema: work; Owner: -
--

ALTER TABLE ONLY work.baskets
    ADD CONSTRAINT baskets_pkey PRIMARY KEY (id);

--
-- Name: device_tokens_device_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX device_tokens_device_idx ON account.device_tokens USING btree (device_id);

--
-- Name: devices_active_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX devices_active_idx ON account.devices USING btree (space_id) WHERE (revoked_at IS NULL);

--
-- Name: devices_live_name; Type: INDEX; Schema: account; Owner: -
--

CREATE UNIQUE INDEX devices_live_name ON account.devices USING btree (space_id, name) WHERE (revoked_at IS NULL);

--
-- Name: devices_user_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX devices_user_idx ON account.devices USING btree (user_id);

--
-- Name: login_links_user; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX login_links_user ON account.login_links USING btree (user_id);

--
-- Name: oauth_clients_space_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX oauth_clients_space_idx ON account.oauth_clients USING btree (space_id);

--
-- Name: oauth_codes_client_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX oauth_codes_client_idx ON account.oauth_codes USING btree (client_id);

--
-- Name: oauth_codes_expires_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX oauth_codes_expires_idx ON account.oauth_codes USING btree (expires_at);

--
-- Name: oauth_tokens_client_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX oauth_tokens_client_idx ON account.oauth_tokens USING btree (client_id);

--
-- Name: oauth_tokens_device_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX oauth_tokens_device_idx ON account.oauth_tokens USING btree (device_id);

--
-- Name: oauth_tokens_expires_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX oauth_tokens_expires_idx ON account.oauth_tokens USING btree (expires_at) WHERE (revoked_at IS NULL);

--
-- Name: space_members_one_owner; Type: INDEX; Schema: account; Owner: -
--

CREATE UNIQUE INDEX space_members_one_owner ON account.space_members USING btree (space_id) WHERE (role = 'owner'::text);

--
-- Name: space_members_user_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX space_members_user_idx ON account.space_members USING btree (user_id);

--
-- Name: web_sessions_expires_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX web_sessions_expires_idx ON account.web_sessions USING btree (expires_at);

--
-- Name: web_sessions_user_idx; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX web_sessions_user_idx ON account.web_sessions USING btree (user_id);

--
-- Name: apps_one_home; Type: INDEX; Schema: blog; Owner: -
--

CREATE UNIQUE INDEX apps_one_home ON blog.apps USING btree (space_id) WHERE home;

--
-- Name: apps_order_idx; Type: INDEX; Schema: blog; Owner: -
--

CREATE INDEX apps_order_idx ON blog.apps USING btree (space_id, sort, created_at);

--
-- Name: pages_app_idx; Type: INDEX; Schema: blog; Owner: -
--

CREATE INDEX pages_app_idx ON blog.pages USING btree (app_id) WHERE (app_id IS NOT NULL);

--
-- Name: account_sessions_account; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX account_sessions_account ON community.account_sessions USING btree (account_id);

--
-- Name: accounts_email_key; Type: INDEX; Schema: community; Owner: -
--

CREATE UNIQUE INDEX accounts_email_key ON community.accounts USING btree (space_id, email) WHERE (email IS NOT NULL);

--
-- Name: accounts_login_key; Type: INDEX; Schema: community; Owner: -
--

CREATE UNIQUE INDEX accounts_login_key ON community.accounts USING btree (space_id, login_id) WHERE (login_id IS NOT NULL);

--
-- Name: app_function_calls_app; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX app_function_calls_app ON community.app_function_calls USING btree (app_id, started_at DESC);

--
-- Name: app_function_calls_old; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX app_function_calls_old ON community.app_function_calls USING btree (started_at);

--
-- Name: app_functions_due; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX app_functions_due ON community.app_functions USING btree (next_due_at) WHERE (next_due_at IS NOT NULL);

--
-- Name: app_row_tasks_app_idx; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX app_row_tasks_app_idx ON community.app_row_tasks USING btree (app_id);

--
-- Name: app_row_tasks_task_idx; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX app_row_tasks_task_idx ON community.app_row_tasks USING btree (task_id);

--
-- Name: app_tables_space; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX app_tables_space ON community.app_tables USING btree (space_id, app_id, name);

--
-- Name: comments_member; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX comments_member ON community.comments USING btree (member_id, created_at DESC);

--
-- Name: comments_topic; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX comments_topic ON community.comments USING btree (topic_id, id);

--
-- Name: decisions_app; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX decisions_app ON community.decisions USING btree (app_id, id DESC);

--
-- Name: members_account; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX members_account ON community.members USING btree (account_id);

--
-- Name: members_account_key; Type: INDEX; Schema: community; Owner: -
--

CREATE UNIQUE INDEX members_account_key ON community.members USING btree (app_id, account_id) WHERE (account_id IS NOT NULL);

--
-- Name: reports_member; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX reports_member ON community.reports USING btree (member_id, created_at DESC);

--
-- Name: reports_once_comment; Type: INDEX; Schema: community; Owner: -
--

CREATE UNIQUE INDEX reports_once_comment ON community.reports USING btree (comment_id, member_id) WHERE (comment_id IS NOT NULL);

--
-- Name: reports_once_topic; Type: INDEX; Schema: community; Owner: -
--

CREATE UNIQUE INDEX reports_once_topic ON community.reports USING btree (topic_id, member_id) WHERE (topic_id IS NOT NULL);

--
-- Name: reports_open; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX reports_open ON community.reports USING btree (app_id, id DESC) WHERE (state = 'open'::text);

--
-- Name: terms_store_version_key; Type: INDEX; Schema: community; Owner: -
--

CREATE UNIQUE INDEX terms_store_version_key ON community.terms USING btree (space_id, kind, version) WHERE (space_id IS NOT NULL);

--
-- Name: topics_list; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX topics_list ON community.topics USING btree (app_id, state, id DESC);

--
-- Name: topics_member; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX topics_member ON community.topics USING btree (member_id, created_at DESC);

--
-- Name: idempotency_created_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX idempotency_created_idx ON platform.idempotency USING btree (created_at);

--
-- Name: notifications_group_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX notifications_group_idx ON platform.notifications USING btree (space_id, group_key) WHERE (read_at IS NULL);

--
-- Name: notifications_push_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX notifications_push_idx ON platform.notifications USING btree (space_id, created_at) WHERE ((push_sent_at IS NULL) AND (severity <> 'log'::text));

--
-- Name: notifications_unread_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX notifications_unread_idx ON platform.notifications USING btree (space_id, created_at DESC) WHERE (read_at IS NULL);

--
-- Name: outbox_failed_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX outbox_failed_idx ON platform.outbox USING btree (space_id, failed_at DESC) WHERE (failed_at IS NOT NULL);

--
-- Name: outbox_pending_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX outbox_pending_idx ON platform.outbox USING btree (next_attempt_at NULLS FIRST, id) WHERE ((processed_at IS NULL) AND (failed_at IS NULL));

--
-- Name: push_subscriptions_space_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX push_subscriptions_space_idx ON platform.push_subscriptions USING btree (space_id);

--
-- Name: push_subscriptions_user_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX push_subscriptions_user_idx ON platform.push_subscriptions USING btree (user_id);

--
-- Name: security_events_list_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX security_events_list_idx ON platform.security_events USING btree (at DESC, id DESC);

--
-- Name: security_events_merge_idx; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX security_events_merge_idx ON platform.security_events USING btree (kind, place, last_at);

--
-- Name: agents_one_lead; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX agents_one_lead ON task.agents USING btree (space_id) WHERE (lead AND (deleted_at IS NULL));

--
-- Name: agents_one_preset; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX agents_one_preset ON task.agents USING btree (space_id, preset) WHERE ((preset IS NOT NULL) AND (deleted_at IS NULL));

--
-- Name: agents_runner_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX agents_runner_idx ON task.agents USING btree (runner_id) WHERE (runner_id IS NOT NULL);

--
-- Name: agents_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX agents_space_idx ON task.agents USING btree (space_id, id);

--
-- Name: api_calls_due; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX api_calls_due ON task.api_calls USING btree (next_at) WHERE (next_at IS NOT NULL);

--
-- Name: api_calls_spend; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX api_calls_spend ON task.api_calls USING btree (connector_id, created_at) WHERE (effect = 'spend'::text);

--
-- Name: approvals_agent_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX approvals_agent_idx ON task.approvals USING btree (agent_id);

--
-- Name: approvals_card; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX approvals_card ON task.approvals USING btree (card_id) WHERE (card_id IS NOT NULL);

--
-- Name: approvals_chat_pending; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX approvals_chat_pending ON task.approvals USING btree (chat_id) WHERE ((chat_id IS NOT NULL) AND (status = 'pending'::text));

--
-- Name: approvals_expiring_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX approvals_expiring_idx ON task.approvals USING btree (expires_at) WHERE ((status = 'pending'::text) AND (expires_at IS NOT NULL));

--
-- Name: approvals_list_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX approvals_list_idx ON task.approvals USING btree (space_id, id DESC);

--
-- Name: approvals_one_card; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX approvals_one_card ON task.approvals USING btree (target_id) WHERE ((action = 'task.chat.result'::text) AND (status = 'pending'::text));

--
-- Name: approvals_one_pending_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX approvals_one_pending_idx ON task.approvals USING btree (task_id) WHERE (status = 'pending'::text);

--
-- Name: approvals_pending_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX approvals_pending_idx ON task.approvals USING btree (space_id, id DESC) WHERE (status = 'pending'::text);

--
-- Name: approvals_task_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX approvals_task_idx ON task.approvals USING btree (task_id);

--
-- Name: chat_updates_chat_n; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX chat_updates_chat_n ON task.chat_updates USING btree (chat_id, n);

--
-- Name: chat_updates_space_n; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX chat_updates_space_n ON task.chat_updates USING btree (space_id, n);

--
-- Name: chat_updates_task; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX chat_updates_task ON task.chat_updates USING btree (task_id, kind);

--
-- Name: chats_agent_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX chats_agent_idx ON task.chats USING btree (agent_id);

--
-- Name: chats_app_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX chats_app_idx ON task.chats USING btree (space_id, app_id, updated_at DESC) WHERE (app_id IS NOT NULL);

--
-- Name: chats_project; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX chats_project ON task.chats USING btree (space_id, project) WHERE (project IS NOT NULL);

--
-- Name: chats_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX chats_space_idx ON task.chats USING btree (space_id, updated_at DESC);

--
-- Name: golden_tasks_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX golden_tasks_space_idx ON task.golden_tasks USING btree (space_id, status);

--
-- Name: learned_rules_active_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX learned_rules_active_idx ON task.learned_rules USING btree (space_id, status, scope);

--
-- Name: output_shares_live; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX output_shares_live ON task.output_shares USING btree (space_id, id DESC) WHERE (ended_at IS NULL);

--
-- Name: output_shares_output; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX output_shares_output ON task.output_shares USING btree (output_id, id DESC);

--
-- Name: outputs_card; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX outputs_card ON task.outputs USING btree (card_id) WHERE (card_id IS NOT NULL);

--
-- Name: outputs_list; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX outputs_list ON task.outputs USING btree (space_id, id DESC) WHERE (deleted_at IS NULL);

--
-- Name: outputs_purge; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX outputs_purge ON task.outputs USING btree (purge_after) WHERE (purge_after IS NOT NULL);

--
-- Name: outputs_task; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX outputs_task ON task.outputs USING btree (task_id);

--
-- Name: profile_notes_live_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX profile_notes_live_idx ON task.profile_notes USING btree (space_id, block, created_at) WHERE (ended_at IS NULL);

--
-- Name: rule_marks_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX rule_marks_space_idx ON task.rule_marks USING btree (space_id, created_at);

--
-- Name: run_usage_space_started; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX run_usage_space_started ON task.run_usage USING btree (space_id, started_at);

--
-- Name: run_usage_task; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX run_usage_task ON task.run_usage USING btree (task_id);

--
-- Name: runners_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX runners_space_idx ON task.runners USING btree (space_id, id);

--
-- Name: schedules_after_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX schedules_after_idx ON task.schedules USING btree (after_id) WHERE (after_id IS NOT NULL);

--
-- Name: schedules_agent_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX schedules_agent_idx ON task.schedules USING btree (agent_id);

--
-- Name: schedules_due_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX schedules_due_idx ON task.schedules USING btree (next_run_at) WHERE enabled;

--
-- Name: schedules_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX schedules_space_idx ON task.schedules USING btree (space_id, id);

--
-- Name: skill_drafts_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX skill_drafts_space_idx ON task.skill_drafts USING btree (space_id, status, created_at);

--
-- Name: skill_uses_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX skill_uses_space_idx ON task.skill_uses USING btree (space_id, created_at);

--
-- Name: sources_task_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX sources_task_idx ON task.sources USING btree (task_id, kind);

--
-- Name: task_events_task_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX task_events_task_idx ON task.task_events USING btree (task_id, id);

--
-- Name: task_events_task_tokens; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX task_events_task_tokens ON task.task_events USING btree (task_id) INCLUDE (tokens, at) WHERE (tokens > 0);

--
-- Name: task_events_tokens_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX task_events_tokens_idx ON task.task_events USING btree (at) WHERE (tokens > 0);

--
-- Name: task_runs_lineage_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX task_runs_lineage_idx ON task.task_runs USING btree (space_id, lineage, started_at DESC) WHERE (lineage IS NOT NULL);

--
-- Name: tasks_agent_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_agent_idx ON task.tasks USING btree (agent_id);

--
-- Name: tasks_lease_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_lease_idx ON task.tasks USING btree (lease_until) WHERE (status = 'running'::text);

--
-- Name: tasks_list_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_list_idx ON task.tasks USING btree (space_id, id DESC);

--
-- Name: tasks_one_open_app_code; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX tasks_one_open_app_code ON task.tasks USING btree (space_id, (((payload -> 'appCode'::text) ->> 'appId'::text))) WHERE ((status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting'::text])) AND (((payload -> 'appCode'::text) ->> 'appId'::text) IS NOT NULL));

--
-- Name: tasks_one_open_page; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX tasks_one_open_page ON task.tasks USING btree (space_id, (((payload -> 'page'::text) ->> 'pageId'::text))) WHERE ((status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting'::text])) AND (((payload -> 'page'::text) ->> 'pageId'::text) IS NOT NULL));

--
-- Name: tasks_parent_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_parent_idx ON task.tasks USING btree (parent_id, id) WHERE (parent_id IS NOT NULL);

--
-- Name: tasks_queued_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_queued_idx ON task.tasks USING btree (space_id, priority DESC, id) WHERE (status = 'queued'::text);

--
-- Name: tasks_request_prefix; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_request_prefix ON task.tasks USING btree (space_id, request_id text_pattern_ops);

--
-- Name: tasks_trash_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_trash_idx ON task.tasks USING btree (space_id, id DESC) WHERE (deleted_at IS NOT NULL);

--
-- Name: tasks_wait_until_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX tasks_wait_until_idx ON task.tasks USING btree (wait_until) WHERE (wait_until IS NOT NULL);

--
-- Name: verdicts_agent_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX verdicts_agent_idx ON task.verdicts USING btree (space_id, agent_id, created_at);

--
-- Name: verdicts_target_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX verdicts_target_idx ON task.verdicts USING btree (space_id, target, created_at);

--
-- Name: categories_name_bigm; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX categories_name_bigm ON vault.categories USING gin (name public.gin_bigm_ops);

--
-- Name: categories_sort_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX categories_sort_idx ON vault.categories USING btree (space_id, sort);

--
-- Name: change_ops_waiting_target; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX change_ops_waiting_target ON vault.change_ops USING btree (target_id) WHERE (status = 'waiting'::text);

--
-- Name: change_sets_by_actor; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX change_sets_by_actor ON vault.change_sets USING btree (actor_id, created_at);

--
-- Name: change_sets_history; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX change_sets_history ON vault.change_sets USING btree (space_id, created_at DESC);

--
-- Name: change_sets_job; Type: INDEX; Schema: vault; Owner: -
--

CREATE UNIQUE INDEX change_sets_job ON vault.change_sets USING btree (job_id) WHERE (job_id IS NOT NULL);

--
-- Name: change_sets_one_reorg; Type: INDEX; Schema: vault; Owner: -
--

CREATE UNIQUE INDEX change_sets_one_reorg ON vault.change_sets USING btree (space_id) WHERE ((kind = 'reorg'::text) AND (status = ANY (ARRAY['open'::text, 'review'::text])));

--
-- Name: change_sets_reverted; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX change_sets_reverted ON vault.change_sets USING btree (reverted_by) WHERE (reverted_by IS NOT NULL);

--
-- Name: change_sets_review; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX change_sets_review ON vault.change_sets USING btree (space_id, submitted_at) WHERE (status = 'review'::text);

--
-- Name: changes_batch_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX changes_batch_idx ON vault.changes USING btree (batch_id);

--
-- Name: changes_created_brin; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX changes_created_brin ON vault.changes USING brin (created_at);

--
-- Name: changes_entity_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX changes_entity_idx ON vault.changes USING btree (entity, entity_id, created_at DESC);

--
-- Name: edges_in_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX edges_in_idx ON vault.edges USING btree (dst) INCLUDE (src, kind) WHERE (deleted_at IS NULL);

--
-- Name: edges_kind_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX edges_kind_idx ON vault.edges USING btree (kind);

--
-- Name: edges_live_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX edges_live_idx ON vault.edges USING btree (space_id) WHERE (deleted_at IS NULL);

--
-- Name: edges_out_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX edges_out_idx ON vault.edges USING btree (src) INCLUDE (dst, kind) WHERE (deleted_at IS NULL);

--
-- Name: edges_replaced_once; Type: INDEX; Schema: vault; Owner: -
--

CREATE UNIQUE INDEX edges_replaced_once ON vault.edges USING btree (dst) WHERE ((kind = 'replaces'::text) AND (deleted_at IS NULL));

--
-- Name: graph_views_default; Type: INDEX; Schema: vault; Owner: -
--

CREATE UNIQUE INDEX graph_views_default ON vault.graph_views USING btree (space_id, audience) WHERE is_default;

--
-- Name: node_layout_node_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX node_layout_node_idx ON vault.node_layout USING btree (node_id);

--
-- Name: nodes_live_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX nodes_live_idx ON vault.nodes USING btree (space_id, kind) WHERE (deleted_at IS NULL);

--
-- Name: nodes_purge_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX nodes_purge_idx ON vault.nodes USING btree (purge_after) WHERE (deleted_at IS NOT NULL);

--
-- Name: run_memos_lineage_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX run_memos_lineage_idx ON vault.run_memos USING btree (space_id, lineage, created_at DESC);

--
-- Name: sessions_agent_flow; Type: INDEX; Schema: vault; Owner: -
--

CREATE UNIQUE INDEX sessions_agent_flow ON vault.sessions USING btree (space_id, source_session_id) WHERE (tool = 'moida-agent'::text);

--
-- Name: sessions_by_wiki; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_by_wiki ON vault.sessions USING btree (space_id, wiki_id);

--
-- Name: sessions_device_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_device_idx ON vault.sessions USING btree (device_id);

--
-- Name: sessions_head_revision_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_head_revision_idx ON vault.sessions USING btree (head_revision_id);

--
-- Name: sessions_inbox; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_inbox ON vault.sessions USING btree (space_id, last_revision_at DESC) WHERE (wiki_id IS NULL);

--
-- Name: sessions_project_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_project_idx ON vault.sessions USING btree (space_id, project);

--
-- Name: sessions_recent_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_recent_idx ON vault.sessions USING btree (space_id, last_revision_at DESC) INCLUDE (head_title, visibility, project);

--
-- Name: sessions_text_bigm; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_text_bigm ON vault.sessions USING gin (head_text public.gin_bigm_ops);

--
-- Name: sessions_title_bigm; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_title_bigm ON vault.sessions USING gin (head_title public.gin_bigm_ops);

--
-- Name: sessions_visibility_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX sessions_visibility_idx ON vault.sessions USING btree (space_id, visibility);

--
-- Name: stale_wikis_space_idx; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX stale_wikis_space_idx ON vault.stale_wikis USING btree (space_id);

--
-- Name: wiki_revisions_base; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wiki_revisions_base ON vault.wiki_revisions USING btree (base_revision_id);

--
-- Name: wiki_revisions_change_set; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wiki_revisions_change_set ON vault.wiki_revisions USING btree (change_set_id);

--
-- Name: wikis_by_category; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wikis_by_category ON vault.wikis USING btree (space_id, category_id);

--
-- Name: wikis_head_revision; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wikis_head_revision ON vault.wikis USING btree (head_revision_id);

--
-- Name: wikis_text_bigm; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wikis_text_bigm ON vault.wikis USING gin (head_text public.gin_bigm_ops);

--
-- Name: wikis_title_bigm; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wikis_title_bigm ON vault.wikis USING gin (title public.gin_bigm_ops);

--
-- Name: wikis_uncategorized; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wikis_uncategorized ON vault.wikis USING btree (space_id) WHERE (category_id IS NULL);

--
-- Name: basket_items_blob_idx; Type: INDEX; Schema: work; Owner: -
--

CREATE INDEX basket_items_blob_idx ON work.basket_items USING btree (blob_hash);

--
-- Name: basket_items_order_idx; Type: INDEX; Schema: work; Owner: -
--

CREATE INDEX basket_items_order_idx ON work.basket_items USING btree (basket_id, sort);

--
-- Name: baskets_space_idx; Type: INDEX; Schema: work; Owner: -
--

CREATE INDEX baskets_space_idx ON work.baskets USING btree (space_id) WHERE (archived_at IS NULL);

--
-- Name: app_code_versions app_code_versions_append_only; Type: TRIGGER; Schema: blog; Owner: -
--

CREATE TRIGGER app_code_versions_append_only BEFORE DELETE OR UPDATE ON blog.app_code_versions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: page_revisions page_revisions_append_only; Type: TRIGGER; Schema: blog; Owner: -
--

CREATE TRIGGER page_revisions_append_only BEFORE DELETE OR UPDATE ON blog.page_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: app_function_calls app_function_calls_append_only; Type: TRIGGER; Schema: community; Owner: -
--

CREATE TRIGGER app_function_calls_append_only BEFORE UPDATE ON community.app_function_calls FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: decisions decisions_append_only; Type: TRIGGER; Schema: community; Owner: -
--

CREATE TRIGGER decisions_append_only BEFORE DELETE OR UPDATE ON community.decisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: terms terms_append_only; Type: TRIGGER; Schema: community; Owner: -
--

CREATE TRIGGER terms_append_only BEFORE DELETE OR UPDATE ON community.terms FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: topic_revisions topic_revisions_append_only; Type: TRIGGER; Schema: community; Owner: -
--

CREATE TRIGGER topic_revisions_append_only BEFORE DELETE OR UPDATE ON community.topic_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: tool_text_revisions tool_text_revisions_append_only; Type: TRIGGER; Schema: mcp; Owner: -
--

CREATE TRIGGER tool_text_revisions_append_only BEFORE DELETE OR UPDATE ON mcp.tool_text_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: agent_revisions agent_revisions_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER agent_revisions_append_only BEFORE DELETE OR UPDATE ON task.agent_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: chat_updates chat_updates_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER chat_updates_append_only BEFORE DELETE OR UPDATE ON task.chat_updates FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: learned_rules learned_rules_fixed; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER learned_rules_fixed BEFORE UPDATE ON task.learned_rules FOR EACH ROW EXECUTE FUNCTION task.learned_rules_fixed();

--
-- Name: learned_rules learned_rules_no_delete; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER learned_rules_no_delete BEFORE DELETE ON task.learned_rules FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: profile_notes profile_notes_fixed; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER profile_notes_fixed BEFORE UPDATE ON task.profile_notes FOR EACH ROW EXECUTE FUNCTION task.profile_notes_fixed();

--
-- Name: rule_marks rule_marks_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER rule_marks_append_only BEFORE DELETE OR UPDATE ON task.rule_marks FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: skill_drafts skill_drafts_fixed; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER skill_drafts_fixed BEFORE UPDATE ON task.skill_drafts FOR EACH ROW EXECUTE FUNCTION task.skill_drafts_fixed();

--
-- Name: skill_drafts skill_drafts_no_delete; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER skill_drafts_no_delete BEFORE DELETE ON task.skill_drafts FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: skill_revisions skill_revisions_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER skill_revisions_append_only BEFORE DELETE OR UPDATE ON task.skill_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: skill_uses skill_uses_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER skill_uses_append_only BEFORE DELETE OR UPDATE ON task.skill_uses FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: sources sources_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER sources_append_only BEFORE DELETE OR UPDATE ON task.sources FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: task_events task_events_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER task_events_append_only BEFORE DELETE OR UPDATE ON task.task_events FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: task_runs task_runs_model_once; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER task_runs_model_once BEFORE UPDATE ON task.task_runs FOR EACH ROW EXECUTE FUNCTION task.task_runs_model_once();

--
-- Name: task_runs task_runs_no_delete; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER task_runs_no_delete BEFORE DELETE ON task.task_runs FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: verdicts verdicts_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER verdicts_append_only BEFORE DELETE OR UPDATE ON task.verdicts FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: run_memos run_memos_append_only; Type: TRIGGER; Schema: vault; Owner: -
--

CREATE TRIGGER run_memos_append_only BEFORE DELETE OR UPDATE ON vault.run_memos FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: session_revisions session_revisions_append_only; Type: TRIGGER; Schema: vault; Owner: -
--

CREATE TRIGGER session_revisions_append_only BEFORE DELETE OR UPDATE ON vault.session_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: session_transcripts session_transcripts_append_only; Type: TRIGGER; Schema: vault; Owner: -
--

CREATE TRIGGER session_transcripts_append_only BEFORE DELETE OR UPDATE ON vault.session_transcripts FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: wiki_revisions wiki_revisions_append_only; Type: TRIGGER; Schema: vault; Owner: -
--

CREATE TRIGGER wiki_revisions_append_only BEFORE DELETE OR UPDATE ON vault.wiki_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: device_tokens device_tokens_device_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.device_tokens
    ADD CONSTRAINT device_tokens_device_id_fkey FOREIGN KEY (device_id) REFERENCES account.devices(id) ON DELETE CASCADE;

--
-- Name: devices devices_space_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.devices
    ADD CONSTRAINT devices_space_id_fkey FOREIGN KEY (space_id) REFERENCES account.spaces(id) ON DELETE CASCADE;

--
-- Name: devices devices_user_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.devices
    ADD CONSTRAINT devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES account.users(id) ON DELETE SET NULL;

--
-- Name: login_links login_links_user_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.login_links
    ADD CONSTRAINT login_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES account.users(id) ON DELETE CASCADE;

--
-- Name: oauth_clients oauth_clients_space_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_clients
    ADD CONSTRAINT oauth_clients_space_id_fkey FOREIGN KEY (space_id) REFERENCES account.spaces(id) ON DELETE CASCADE;

--
-- Name: oauth_codes oauth_codes_client_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_codes
    ADD CONSTRAINT oauth_codes_client_id_fkey FOREIGN KEY (client_id) REFERENCES account.oauth_clients(client_id) ON DELETE CASCADE;

--
-- Name: oauth_tokens oauth_tokens_client_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_tokens
    ADD CONSTRAINT oauth_tokens_client_id_fkey FOREIGN KEY (client_id) REFERENCES account.oauth_clients(client_id) ON DELETE SET NULL;

--
-- Name: oauth_tokens oauth_tokens_device_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oauth_tokens
    ADD CONSTRAINT oauth_tokens_device_id_fkey FOREIGN KEY (device_id) REFERENCES account.devices(id) ON DELETE CASCADE;

--
-- Name: settings settings_space_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.settings
    ADD CONSTRAINT settings_space_id_fkey FOREIGN KEY (space_id) REFERENCES account.spaces(id) ON DELETE CASCADE;

--
-- Name: space_members space_members_space_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.space_members
    ADD CONSTRAINT space_members_space_id_fkey FOREIGN KEY (space_id) REFERENCES account.spaces(id) ON DELETE CASCADE;

--
-- Name: space_members space_members_user_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.space_members
    ADD CONSTRAINT space_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES account.users(id) ON DELETE CASCADE;

--
-- Name: web_sessions web_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.web_sessions
    ADD CONSTRAINT web_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES account.users(id) ON DELETE CASCADE;

--
-- Name: page_revisions page_revisions_page_id_fkey; Type: FK CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.page_revisions
    ADD CONSTRAINT page_revisions_page_id_fkey FOREIGN KEY (page_id) REFERENCES blog.pages(id);

--
-- Name: pages pages_app_id_fkey; Type: FK CONSTRAINT; Schema: blog; Owner: -
--

ALTER TABLE ONLY blog.pages
    ADD CONSTRAINT pages_app_id_fkey FOREIGN KEY (app_id) REFERENCES blog.apps(id) ON DELETE RESTRICT;

--
-- Name: account_sessions account_sessions_account_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.account_sessions
    ADD CONSTRAINT account_sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES community.accounts(id) ON DELETE CASCADE;

--
-- Name: comments comments_member_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.comments
    ADD CONSTRAINT comments_member_id_fkey FOREIGN KEY (member_id) REFERENCES community.members(id);

--
-- Name: comments comments_topic_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.comments
    ADD CONSTRAINT comments_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES community.topics(id);

--
-- Name: decisions decisions_comment_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.decisions
    ADD CONSTRAINT decisions_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES community.comments(id);

--
-- Name: decisions decisions_member_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.decisions
    ADD CONSTRAINT decisions_member_id_fkey FOREIGN KEY (member_id) REFERENCES community.members(id);

--
-- Name: decisions decisions_topic_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.decisions
    ADD CONSTRAINT decisions_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES community.topics(id);

--
-- Name: members members_account_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.members
    ADD CONSTRAINT members_account_id_fkey FOREIGN KEY (account_id) REFERENCES community.accounts(id);

--
-- Name: reports reports_comment_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.reports
    ADD CONSTRAINT reports_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES community.comments(id);

--
-- Name: reports reports_member_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.reports
    ADD CONSTRAINT reports_member_id_fkey FOREIGN KEY (member_id) REFERENCES community.members(id);

--
-- Name: reports reports_topic_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.reports
    ADD CONSTRAINT reports_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES community.topics(id);

--
-- Name: topic_revisions topic_revisions_topic_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.topic_revisions
    ADD CONSTRAINT topic_revisions_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES community.topics(id);

--
-- Name: topics topics_member_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.topics
    ADD CONSTRAINT topics_member_id_fkey FOREIGN KEY (member_id) REFERENCES community.members(id);

--
-- Name: tool_text_revisions tool_text_revisions_tool_text_id_fkey; Type: FK CONSTRAINT; Schema: mcp; Owner: -
--

ALTER TABLE ONLY mcp.tool_text_revisions
    ADD CONSTRAINT tool_text_revisions_tool_text_id_fkey FOREIGN KEY (tool_text_id) REFERENCES mcp.tool_texts(id);

--
-- Name: plugin_settings plugin_settings_plugin_fkey; Type: FK CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.plugin_settings
    ADD CONSTRAINT plugin_settings_plugin_fkey FOREIGN KEY (plugin) REFERENCES platform.plugins(name) ON DELETE CASCADE;

--
-- Name: agent_revisions agent_revisions_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.agent_revisions
    ADD CONSTRAINT agent_revisions_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: agents agents_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.agents
    ADD CONSTRAINT agents_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES task.agents(id);

--
-- Name: agents agents_runner_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.agents
    ADD CONSTRAINT agents_runner_id_fkey FOREIGN KEY (runner_id) REFERENCES task.runners(id);

--
-- Name: api_calls api_calls_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_calls
    ADD CONSTRAINT api_calls_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id) ON DELETE SET NULL;

--
-- Name: api_calls api_calls_connector_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_calls
    ADD CONSTRAINT api_calls_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES task.api_connectors(id) ON DELETE CASCADE;

--
-- Name: api_calls api_calls_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_calls
    ADD CONSTRAINT api_calls_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id) ON DELETE SET NULL;

--
-- Name: api_connectors api_connectors_proposed_by_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.api_connectors
    ADD CONSTRAINT api_connectors_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES task.agents(id) ON DELETE SET NULL;

--
-- Name: approvals approvals_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.approvals
    ADD CONSTRAINT approvals_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: approvals approvals_card_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.approvals
    ADD CONSTRAINT approvals_card_id_fkey FOREIGN KEY (card_id) REFERENCES task.approvals(id);

--
-- Name: approvals approvals_chat_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.approvals
    ADD CONSTRAINT approvals_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES task.chats(id);

--
-- Name: approvals approvals_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.approvals
    ADD CONSTRAINT approvals_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: chat_updates chat_updates_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chat_updates
    ADD CONSTRAINT chat_updates_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: chat_updates chat_updates_chat_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chat_updates
    ADD CONSTRAINT chat_updates_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES task.chats(id);

--
-- Name: chat_updates chat_updates_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chat_updates
    ADD CONSTRAINT chat_updates_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: chats chats_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.chats
    ADD CONSTRAINT chats_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: external_tools external_tools_proposed_by_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.external_tools
    ADD CONSTRAINT external_tools_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES task.agents(id) ON DELETE SET NULL;

--
-- Name: golden_tasks golden_tasks_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.golden_tasks
    ADD CONSTRAINT golden_tasks_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: golden_tasks golden_tasks_source_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.golden_tasks
    ADD CONSTRAINT golden_tasks_source_task_id_fkey FOREIGN KEY (source_task_id) REFERENCES task.tasks(id);

--
-- Name: learned_rules learned_rules_approval_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.learned_rules
    ADD CONSTRAINT learned_rules_approval_id_fkey FOREIGN KEY (approval_id) REFERENCES task.approvals(id);

--
-- Name: learned_rules learned_rules_replaced_by_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.learned_rules
    ADD CONSTRAINT learned_rules_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES task.learned_rules(id);

--
-- Name: output_shares output_shares_output_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.output_shares
    ADD CONSTRAINT output_shares_output_id_fkey FOREIGN KEY (output_id) REFERENCES task.outputs(id) ON DELETE CASCADE;

--
-- Name: outputs outputs_card_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outputs
    ADD CONSTRAINT outputs_card_id_fkey FOREIGN KEY (card_id) REFERENCES task.approvals(id);

--
-- Name: outputs outputs_run_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outputs
    ADD CONSTRAINT outputs_run_id_fkey FOREIGN KEY (run_id) REFERENCES task.task_runs(id);

--
-- Name: outputs outputs_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outputs
    ADD CONSTRAINT outputs_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: profile_notes profile_notes_approval_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.profile_notes
    ADD CONSTRAINT profile_notes_approval_id_fkey FOREIGN KEY (approval_id) REFERENCES task.approvals(id);

--
-- Name: rule_marks rule_marks_rule_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.rule_marks
    ADD CONSTRAINT rule_marks_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES task.learned_rules(id);

--
-- Name: rule_marks rule_marks_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.rule_marks
    ADD CONSTRAINT rule_marks_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: run_usage run_usage_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.run_usage
    ADD CONSTRAINT run_usage_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: run_usage run_usage_run_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.run_usage
    ADD CONSTRAINT run_usage_run_id_fkey FOREIGN KEY (run_id) REFERENCES task.task_runs(id);

--
-- Name: run_usage run_usage_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.run_usage
    ADD CONSTRAINT run_usage_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: schedules schedules_after_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.schedules
    ADD CONSTRAINT schedules_after_id_fkey FOREIGN KEY (after_id) REFERENCES task.schedules(id) ON DELETE SET NULL;

--
-- Name: schedules schedules_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.schedules
    ADD CONSTRAINT schedules_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: schedules schedules_chat_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.schedules
    ADD CONSTRAINT schedules_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES task.chats(id) ON DELETE SET NULL;

--
-- Name: skill_drafts skill_drafts_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_drafts
    ADD CONSTRAINT skill_drafts_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: skill_drafts skill_drafts_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_drafts
    ADD CONSTRAINT skill_drafts_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: skill_revisions skill_revisions_skill_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_revisions
    ADD CONSTRAINT skill_revisions_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES task.skills(id);

--
-- Name: skill_uses skill_uses_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_uses
    ADD CONSTRAINT skill_uses_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: skill_uses skill_uses_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skill_uses
    ADD CONSTRAINT skill_uses_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: skills skills_pilot_draft_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.skills
    ADD CONSTRAINT skills_pilot_draft_id_fkey FOREIGN KEY (pilot_draft_id) REFERENCES task.skill_drafts(id);

--
-- Name: sources sources_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.sources
    ADD CONSTRAINT sources_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: task_events task_events_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.task_events
    ADD CONSTRAINT task_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: task_runs task_runs_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.task_runs
    ADD CONSTRAINT task_runs_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: task_runs task_runs_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.task_runs
    ADD CONSTRAINT task_runs_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: tasks tasks_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.tasks
    ADD CONSTRAINT tasks_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: tasks tasks_parent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.tasks
    ADD CONSTRAINT tasks_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES task.tasks(id);

--
-- Name: verdicts verdicts_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.verdicts
    ADD CONSTRAINT verdicts_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: verdicts verdicts_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.verdicts
    ADD CONSTRAINT verdicts_task_id_fkey FOREIGN KEY (task_id) REFERENCES task.tasks(id);

--
-- Name: categories categories_node_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.categories
    ADD CONSTRAINT categories_node_id_fkey FOREIGN KEY (node_id) REFERENCES vault.nodes(id) ON DELETE CASCADE;

--
-- Name: change_ops change_ops_change_set_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.change_ops
    ADD CONSTRAINT change_ops_change_set_id_fkey FOREIGN KEY (change_set_id) REFERENCES vault.change_sets(id) ON DELETE CASCADE;

--
-- Name: change_sets change_sets_reverted_by_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.change_sets
    ADD CONSTRAINT change_sets_reverted_by_fkey FOREIGN KEY (reverted_by) REFERENCES vault.change_sets(id);

--
-- Name: edges edges_dst_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.edges
    ADD CONSTRAINT edges_dst_fkey FOREIGN KEY (dst) REFERENCES vault.nodes(id) ON DELETE CASCADE;

--
-- Name: edges edges_kind_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.edges
    ADD CONSTRAINT edges_kind_fkey FOREIGN KEY (kind) REFERENCES vault.edge_kinds(name);

--
-- Name: edges edges_src_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.edges
    ADD CONSTRAINT edges_src_fkey FOREIGN KEY (src) REFERENCES vault.nodes(id) ON DELETE CASCADE;

--
-- Name: node_layout node_layout_node_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.node_layout
    ADD CONSTRAINT node_layout_node_id_fkey FOREIGN KEY (node_id) REFERENCES vault.nodes(id) ON DELETE CASCADE;

--
-- Name: node_layout node_layout_view_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.node_layout
    ADD CONSTRAINT node_layout_view_id_fkey FOREIGN KEY (view_id) REFERENCES vault.graph_views(id) ON DELETE CASCADE;

--
-- Name: nodes nodes_kind_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.nodes
    ADD CONSTRAINT nodes_kind_fkey FOREIGN KEY (kind) REFERENCES vault.node_kinds(name);

--
-- Name: run_memos run_memos_session_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.run_memos
    ADD CONSTRAINT run_memos_session_id_fkey FOREIGN KEY (session_id) REFERENCES vault.sessions(node_id) ON DELETE CASCADE;

--
-- Name: session_revisions session_revisions_session_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_revisions
    ADD CONSTRAINT session_revisions_session_id_fkey FOREIGN KEY (session_id) REFERENCES vault.sessions(node_id) ON DELETE CASCADE;

--
-- Name: session_transcripts session_transcripts_session_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.session_transcripts
    ADD CONSTRAINT session_transcripts_session_id_fkey FOREIGN KEY (session_id) REFERENCES vault.sessions(node_id) ON DELETE CASCADE;

--
-- Name: sessions sessions_head_revision_fk; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.sessions
    ADD CONSTRAINT sessions_head_revision_fk FOREIGN KEY (head_revision_id) REFERENCES vault.session_revisions(id) DEFERRABLE INITIALLY DEFERRED;

--
-- Name: sessions sessions_node_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.sessions
    ADD CONSTRAINT sessions_node_id_fkey FOREIGN KEY (node_id) REFERENCES vault.nodes(id) ON DELETE CASCADE;

--
-- Name: sessions sessions_wiki_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.sessions
    ADD CONSTRAINT sessions_wiki_id_fkey FOREIGN KEY (wiki_id) REFERENCES vault.wikis(node_id) ON DELETE SET NULL;

--
-- Name: stale_wikis stale_wikis_wiki_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.stale_wikis
    ADD CONSTRAINT stale_wikis_wiki_id_fkey FOREIGN KEY (wiki_id) REFERENCES vault.wikis(node_id) ON DELETE CASCADE;

--
-- Name: wiki_revisions wiki_revisions_base_revision_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_revisions
    ADD CONSTRAINT wiki_revisions_base_revision_id_fkey FOREIGN KEY (base_revision_id) REFERENCES vault.wiki_revisions(id);

--
-- Name: wiki_revisions wiki_revisions_change_set_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_revisions
    ADD CONSTRAINT wiki_revisions_change_set_id_fkey FOREIGN KEY (change_set_id) REFERENCES vault.change_sets(id);

--
-- Name: wiki_revisions wiki_revisions_wiki_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_revisions
    ADD CONSTRAINT wiki_revisions_wiki_id_fkey FOREIGN KEY (wiki_id) REFERENCES vault.wikis(node_id) ON DELETE CASCADE;

--
-- Name: wikis wikis_category_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wikis
    ADD CONSTRAINT wikis_category_id_fkey FOREIGN KEY (category_id) REFERENCES vault.categories(node_id) ON DELETE RESTRICT;

--
-- Name: wikis wikis_head_revision_fk; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wikis
    ADD CONSTRAINT wikis_head_revision_fk FOREIGN KEY (head_revision_id) REFERENCES vault.wiki_revisions(id) DEFERRABLE INITIALLY DEFERRED;

--
-- Name: wikis wikis_node_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wikis
    ADD CONSTRAINT wikis_node_id_fkey FOREIGN KEY (node_id) REFERENCES vault.nodes(id) ON DELETE CASCADE;

--
-- Name: basket_items basket_items_basket_id_fkey; Type: FK CONSTRAINT; Schema: work; Owner: -
--

ALTER TABLE ONLY work.basket_items
    ADD CONSTRAINT basket_items_basket_id_fkey FOREIGN KEY (basket_id) REFERENCES work.baskets(id) ON DELETE CASCADE;

--
-- Name: FUNCTION app_row_history(); Type: ACL; Schema: community; Owner: -
--

REVOKE ALL ON FUNCTION community.app_row_history() FROM PUBLIC;

--
-- PostgreSQL database dump complete
--

-- 처음 값
INSERT INTO vault.edge_kinds VALUES ('material', true, true, '세션 → 대표가 아닌 다른 wiki의 재료');
INSERT INTO vault.edge_kinds VALUES ('link', false, true, 'wiki ↔ wiki 링크');
INSERT INTO vault.edge_kinds VALUES ('similar', false, true, '세션 ↔ 세션, 의미 검색으로 계산한 비슷함');
INSERT INTO vault.edge_kinds VALUES ('replaces', true, true, 'wiki → 대체한 옛 wiki. 옛 wiki는 히스토리');
INSERT INTO vault.node_kinds VALUES ('session', 'AI 작업 세션');
INSERT INTO vault.node_kinds VALUES ('category', '지도의 구역. 사람이 만들고 AI는 제안만 한다');
INSERT INTO vault.node_kinds VALUES ('wiki', '여러 세션을 모아 쓴 정리 문서');

-- migrate:down
-- 되돌리지 않는다 (새 기준)
