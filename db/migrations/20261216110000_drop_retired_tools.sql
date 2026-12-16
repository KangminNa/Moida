-- migrate:up
-- 새 방향(서버 컨트롤 센터 · 허브, 2026-12-16 R1~R3)에 쓰지 않는 기능의 표를 지운다 (원칙 2의 예외, 지우기 전에 백업 zip).
-- 작업장 · Penpot(스키마 workshop) · 캘린더(calendar) · OIDC 키 · 코드(account) · 모인 오류(platform),
-- task의 바깥 연결 키 · 요청 · 바깥 에이전트 · 골든 · 설정 견주기 · 웹에서 찾기 · 끝까지 모드 · 프로젝트 도구, 그 칸들.
-- 지운 종류의 열린 일 · 기다리는 승인은 취소하고, 바깥 에이전트는 휴지통으로 보낸다.

UPDATE task.approvals SET status = 'cancelled', decided_at = now(), version = version + 1
WHERE status IN ('pending', 'revision_requested')
  AND (action LIKE 'workshop.%' OR action LIKE 'calendar.%'
    OR action IN ('task.golden.propose', 'task.trial.propose')
    OR task_id IN (SELECT id FROM task.tasks
      WHERE kind IN ('make', 'outside', 'room_review', 'room_retro', 'code_review', 'web_find', 'self_fix')));

UPDATE task.tasks SET status = 'cancelled', wait_reason = NULL, wait_until = NULL, lease_until = NULL,
  leased_by = NULL, finished_at = now(), version = version + 1
WHERE status IN ('queued', 'running', 'waiting')
  AND kind IN ('make', 'outside', 'room_review', 'room_retro', 'code_review', 'web_find', 'self_fix');

UPDATE task.agents SET deleted_at = now(), version = version + 1
WHERE deleted_at IS NULL AND id IN (SELECT agent_id FROM task.outside_agents);

UPDATE task.skills SET pilot_phase = 'share' WHERE pilot_phase = 'trial';

ALTER TABLE task.chats DROP COLUMN service_key_id;
ALTER TABLE task.chats DROP COLUMN room_id;
ALTER TABLE task.schedules DROP COLUMN room_id;
DROP INDEX task.work_items_room;
ALTER TABLE task.work_items DROP COLUMN room_id;
DROP INDEX task.projects_self_fix;
ALTER TABLE task.projects DROP COLUMN self_fix;

DROP TABLE task.service_runs, task.service_keys, task.outside_agents, task.golden_tasks, task.config_trials,
  task.web_finds, task.project_run_checks, task.project_runs, task.project_tool_revisions, task.project_tools;
DROP TABLE account.oidc_codes, account.oidc_keys;
DROP TABLE platform.error_marks;
DROP SCHEMA workshop CASCADE;
DROP SCHEMA calendar CASCADE;

-- migrate:down
-- 지운 것을 지운 때의 모양 그대로 되살린다 (빈 표, pg_dump로 뽑은 정의). CI가 모든 마이그레이션을 되돌려 보기 때문.
-- 취소한 일 · 승인, 휴지통에 보낸 바깥 에이전트, 시범 단계는 돌아오지 않는다.

--

--
-- Name: calendar; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA calendar;

--
-- Name: workshop; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA workshop;

--
-- Name: brief_lines_fixed(); Type: FUNCTION; Schema: workshop; Owner: -
--

CREATE FUNCTION workshop.brief_lines_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.section IS DISTINCT FROM OLD.section
    OR NEW.by_kind IS DISTINCT FROM OLD.by_kind OR NEW.by_id IS DISTINCT FROM OLD.by_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at) THEN
    RAISE EXCEPTION '기억의 줄은 바꾸지 않아요 (옛 줄을 끝내고 새 줄을 써요)';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: reviews_fixed(); Type: FUNCTION; Schema: workshop; Owner: -
--

CREATE FUNCTION workshop.reviews_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.item_version_id IS DISTINCT FROM OLD.item_version_id OR NEW.item_id IS DISTINCT FROM OLD.item_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR OLD.state IN ('done', 'skipped', 'failed')
    OR (OLD.state = 'open' AND NEW.state IN ('queued', 'skipped')) THEN
    RAISE EXCEPTION '검토는 앞으로만 바뀌어요';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: room_kind_fixed(); Type: FUNCTION; Schema: workshop; Owner: -
--

CREATE FUNCTION workshop.room_kind_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'workshop.rooms.kind는 바꾸지 않는다' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: suggestions_fixed(); Type: FUNCTION; Schema: workshop; Owner: -
--

CREATE FUNCTION workshop.suggestions_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.item_id IS DISTINCT FROM OLD.item_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR NEW.base_n IS DISTINCT FROM OLD.base_n OR NEW.by_kind IS DISTINCT FROM OLD.by_kind
    OR NEW.by_id IS DISTINCT FROM OLD.by_id OR OLD.state = 'closed' THEN
    RAISE EXCEPTION '제안은 바꾸지 않아요 (닫기만 해요)';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: template_kind_fixed(); Type: FUNCTION; Schema: workshop; Owner: -
--

CREATE FUNCTION workshop.template_kind_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.kind <> OLD.kind THEN RAISE EXCEPTION 'workshop.templates.kind는 바꾸지 않는다'; END IF;
  RETURN NEW;
END $$;

--
-- Name: event_revisions; Type: TABLE; Schema: calendar; Owner: -
--

CREATE TABLE calendar.event_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    event_id uuid NOT NULL,
    revision integer NOT NULL,
    title text NOT NULL,
    note text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    all_day boolean NOT NULL,
    time_zone text NOT NULL,
    repeat jsonb NOT NULL,
    remind_minutes integer[] NOT NULL,
    project_id uuid,
    deleted boolean DEFAULT false NOT NULL,
    changed_by text NOT NULL,
    changed_by_task uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_revisions_changed_by_check CHECK ((changed_by = ANY (ARRAY['owner'::text, 'moda'::text]))),
    CONSTRAINT event_revisions_revision_check CHECK ((revision > 0))
);

--
-- Name: events; Type: TABLE; Schema: calendar; Owner: -
--

CREATE TABLE calendar.events (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    request_id text NOT NULL,
    title text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    all_day boolean DEFAULT false NOT NULL,
    time_zone text NOT NULL,
    repeat jsonb DEFAULT '{"every": "none"}'::jsonb NOT NULL,
    remind_minutes integer[] DEFAULT '{}'::integer[] NOT NULL,
    project_id uuid,
    made_by text NOT NULL,
    made_by_task uuid,
    revision integer DEFAULT 1 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT events_made_by_check CHECK ((made_by = ANY (ARRAY['owner'::text, 'moda'::text]))),
    CONSTRAINT events_made_by_task CHECK (((made_by = 'moda'::text) = (made_by_task IS NOT NULL))),
    CONSTRAINT events_note_check CHECK ((char_length(note) <= 2000)),
    CONSTRAINT events_order CHECK ((ends_at >= starts_at)),
    CONSTRAINT events_remind_minutes_check CHECK (((cardinality(remind_minutes) <= 3) AND (0 <= ALL (remind_minutes)) AND (10080 >= ALL (remind_minutes)))),
    CONSTRAINT events_repeat_check CHECK ((jsonb_typeof(repeat) = 'object'::text)),
    CONSTRAINT events_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT events_revision_check CHECK ((revision > 0)),
    CONSTRAINT events_time_zone_check CHECK (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64))),
    CONSTRAINT events_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);

--
-- Name: reminder_marks; Type: TABLE; Schema: calendar; Owner: -
--

CREATE TABLE calendar.reminder_marks (
    event_id uuid NOT NULL,
    occurs_at timestamp with time zone NOT NULL,
    minutes integer NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reminder_marks_minutes_check CHECK (((minutes >= 0) AND (minutes <= 10080)))
);

--
-- Name: settings; Type: TABLE; Schema: calendar; Owner: -
--

CREATE TABLE calendar.settings (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    today_at integer,
    default_remind integer[] DEFAULT '{10}'::integer[] NOT NULL,
    time_zone text NOT NULL,
    today_sent_on text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    feed_token_hash text,
    feed_prefix text,
    feed_made_at timestamp with time zone,
    CONSTRAINT settings_default_remind_check CHECK (((cardinality(default_remind) <= 3) AND (0 <= ALL (default_remind)) AND (10080 >= ALL (default_remind)))),
    CONSTRAINT settings_feed_prefix_check CHECK (((char_length(feed_prefix) >= 1) AND (char_length(feed_prefix) <= 32))),
    CONSTRAINT settings_feed_together CHECK ((((feed_token_hash IS NULL) = (feed_prefix IS NULL)) AND ((feed_token_hash IS NULL) = (feed_made_at IS NULL)))),
    CONSTRAINT settings_feed_token_hash_check CHECK ((feed_token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT settings_time_zone_check CHECK (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64))),
    CONSTRAINT settings_today_at_check CHECK (((today_at >= 0) AND (today_at <= 1439))),
    CONSTRAINT settings_today_sent_on_check CHECK ((today_sent_on ~ '^\d{4}-\d{2}-\d{2}$'::text))
);

--
-- Name: brief_lines; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.brief_lines (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    section text NOT NULL,
    body text NOT NULL,
    by_kind text NOT NULL,
    by_id uuid,
    task_id uuid,
    ended_at timestamp with time zone,
    ended_by text,
    proposed_end text,
    proposed_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT brief_lines_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 300))),
    CONSTRAINT brief_lines_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'agent'::text]))),
    CONSTRAINT brief_lines_ended CHECK (((ended_at IS NULL) = (ended_by IS NULL))),
    CONSTRAINT brief_lines_ended_by_check CHECK ((ended_by = ANY (ARRAY['owner'::text, 'agent'::text]))),
    CONSTRAINT brief_lines_proposal CHECK (((proposed_end IS NULL) OR ((by_kind = 'owner'::text) AND (ended_at IS NULL)))),
    CONSTRAINT brief_lines_proposed_end_check CHECK (((char_length(proposed_end) >= 1) AND (char_length(proposed_end) <= 300))),
    CONSTRAINT brief_lines_section_check CHECK ((section = ANY (ARRAY['goal'::text, 'decision'::text, 'rejected'::text, 'feedback'::text, 'question'::text, 'next'::text])))
);

--
-- Name: card_pages; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.card_pages (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    item_version_id uuid NOT NULL,
    page integer NOT NULL,
    blob_hash text NOT NULL,
    bytes bigint NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_pages_blob_hash_check CHECK ((blob_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT card_pages_bytes_check CHECK ((bytes > 0)),
    CONSTRAINT card_pages_height_check CHECK (((height >= 100) AND (height <= 4000))),
    CONSTRAINT card_pages_page_check CHECK (((page >= 1) AND (page <= 20))),
    CONSTRAINT card_pages_width_check CHECK (((width >= 100) AND (width <= 4000)))
);

--
-- Name: comments; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.comments (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    room_id uuid NOT NULL,
    item_version_id uuid,
    anchor jsonb,
    body text NOT NULL,
    by_kind text NOT NULL,
    by_id uuid,
    resolved_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    space_id uuid NOT NULL,
    review_id uuid,
    CONSTRAINT comments_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT comments_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'agent'::text])))
);

--
-- Name: design_files; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.design_files (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    item_id uuid NOT NULL,
    ai_file_id uuid NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_at timestamp with time zone,
    applied_by_kind text,
    applied_by_id uuid,
    replaced_file_id uuid,
    CONSTRAINT design_files_applied CHECK ((((applied_at IS NULL) = (applied_by_kind IS NULL)) AND ((applied_at IS NULL) = (replaced_file_id IS NULL)))),
    CONSTRAINT design_files_applied_by_kind_check CHECK ((applied_by_kind = 'owner'::text))
);

--
-- Name: design_runs; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.design_runs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    item_id uuid NOT NULL,
    ai_file_id uuid NOT NULL,
    actor_kind text NOT NULL,
    actor_id uuid,
    task_id uuid,
    review_id uuid,
    code text NOT NULL,
    note text,
    ok boolean NOT NULL,
    result text NOT NULL,
    ms integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT design_runs_actor_kind_check CHECK ((actor_kind = 'agent'::text)),
    CONSTRAINT design_runs_code_check CHECK (((char_length(code) >= 1) AND (char_length(code) <= 20000))),
    CONSTRAINT design_runs_ms_check CHECK ((ms >= 0)),
    CONSTRAINT design_runs_note_check CHECK ((char_length(note) <= 300)),
    CONSTRAINT design_runs_result_check CHECK ((char_length(result) <= 2000))
);

--
-- Name: handoffs; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.handoffs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    from_room_id uuid NOT NULL,
    to_room_id uuid NOT NULL,
    item_version_id uuid NOT NULL,
    note text,
    by_kind text NOT NULL,
    by_id uuid,
    request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT handoffs_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'agent'::text]))),
    CONSTRAINT handoffs_note_check CHECK (((char_length(note) >= 1) AND (char_length(note) <= 500))),
    CONSTRAINT handoffs_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT handoffs_self CHECK ((from_room_id <> to_room_id))
);

--
-- Name: item_drafts; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.item_drafts (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    item_id uuid NOT NULL,
    space_id uuid NOT NULL,
    state bytea NOT NULL,
    base_n integer DEFAULT 0 NOT NULL,
    updated_by_kind text NOT NULL,
    updated_by_id uuid,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT item_drafts_base_n_check CHECK ((base_n >= 0)),
    CONSTRAINT item_drafts_state_check CHECK ((octet_length(state) <= 2097152)),
    CONSTRAINT item_drafts_updated_by_kind_check CHECK ((updated_by_kind = 'owner'::text))
);

--
-- Name: item_versions; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.item_versions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    item_id uuid NOT NULL,
    n integer NOT NULL,
    body text,
    blob_hash text,
    mime text,
    bytes bigint DEFAULT 0 NOT NULL,
    output_id uuid,
    by_kind text NOT NULL,
    by_id uuid,
    engine text,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_blob_hash text,
    source_bytes bigint DEFAULT 0 NOT NULL,
    penpot_revn integer,
    card_slots jsonb,
    template_version_id uuid,
    link jsonb,
    CONSTRAINT item_versions_blob_hash_check CHECK ((blob_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT item_versions_body_check CHECK ((char_length(body) <= 200000)),
    CONSTRAINT item_versions_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'agent'::text]))),
    CONSTRAINT item_versions_bytes_check CHECK ((bytes >= 0)),
    CONSTRAINT item_versions_card CHECK ((((card_slots IS NULL) = (template_version_id IS NULL)) AND ((card_slots IS NULL) OR ((body IS NULL) AND (blob_hash IS NOT NULL))))),
    CONSTRAINT item_versions_card_slots_check CHECK (((jsonb_typeof(card_slots) = 'object'::text) AND (octet_length((card_slots)::text) <= 200000))),
    CONSTRAINT item_versions_content CHECK (
CASE
    WHEN (link IS NOT NULL) THEN ((body IS NULL) AND (blob_hash IS NULL) AND (source_blob_hash IS NULL) AND (penpot_revn IS NULL))
    WHEN (source_blob_hash IS NULL) THEN (((body IS NULL) <> (blob_hash IS NULL)) AND (penpot_revn IS NULL))
    ELSE ((body IS NULL) AND (penpot_revn IS NOT NULL))
END),
    CONSTRAINT item_versions_engine_check CHECK ((char_length(engine) <= 40)),
    CONSTRAINT item_versions_link_check CHECK (((jsonb_typeof(link) = 'object'::text) AND (octet_length((link)::text) <= 2500))),
    CONSTRAINT item_versions_mime_check CHECK ((char_length(mime) <= 100)),
    CONSTRAINT item_versions_n_check CHECK ((n >= 1)),
    CONSTRAINT item_versions_note_check CHECK ((char_length(note) <= 300)),
    CONSTRAINT item_versions_penpot_revn_check CHECK ((penpot_revn >= 0)),
    CONSTRAINT item_versions_source_blob_hash_check CHECK ((source_blob_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT item_versions_source_bytes_check CHECK ((source_bytes >= 0))
);

--
-- Name: items; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.items (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    by_kind text NOT NULL,
    by_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    penpot_file_id uuid,
    CONSTRAINT items_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'agent'::text]))),
    CONSTRAINT items_kind_check CHECK ((kind = ANY (ARRAY['post'::text, 'file'::text, 'draft'::text, 'penpot'::text, 'card'::text, 'link'::text, 'video'::text]))),
    CONSTRAINT items_penpot CHECK (((kind = 'penpot'::text) = (penpot_file_id IS NOT NULL))),
    CONSTRAINT items_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 120)))
);

--
-- Name: penpot_settings; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.penpot_settings (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    token_ciphertext bytea,
    token_nonce bytea,
    profile_email text,
    checked_at timestamp with time zone,
    error text,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    moda_profile_id uuid,
    moda_token_ciphertext bytea,
    moda_token_nonce bytea,
    moda_mcp_ciphertext bytea,
    moda_mcp_nonce bytea,
    moda_checked_at timestamp with time zone,
    moda_error text,
    CONSTRAINT penpot_settings_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT penpot_settings_moda CHECK (((moda_profile_id IS NULL) = (moda_token_ciphertext IS NULL))),
    CONSTRAINT penpot_settings_moda_error_check CHECK ((char_length(moda_error) <= 500)),
    CONSTRAINT penpot_settings_moda_mcp CHECK (((moda_mcp_ciphertext IS NULL) = (moda_mcp_nonce IS NULL))),
    CONSTRAINT penpot_settings_moda_token CHECK (((moda_token_ciphertext IS NULL) = (moda_token_nonce IS NULL))),
    CONSTRAINT penpot_settings_token CHECK (((token_ciphertext IS NULL) = (token_nonce IS NULL)))
);

--
-- Name: reviews; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.reviews (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_version_id uuid NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    skip_reason text,
    verdict text,
    summary text DEFAULT ''::text NOT NULL,
    opened_at timestamp with time zone,
    ended_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reviews_skip_reason_check CHECK ((skip_reason = ANY (ARRAY['newer'::text, 'daily_limit'::text, 'off'::text]))),
    CONSTRAINT reviews_skipped CHECK (((state = 'skipped'::text) = (skip_reason IS NOT NULL))),
    CONSTRAINT reviews_state_check CHECK ((state = ANY (ARRAY['queued'::text, 'open'::text, 'done'::text, 'skipped'::text, 'failed'::text]))),
    CONSTRAINT reviews_summary_check CHECK ((char_length(summary) <= 500)),
    CONSTRAINT reviews_verdict CHECK (((state = 'done'::text) = (verdict IS NOT NULL))),
    CONSTRAINT reviews_verdict_check CHECK ((verdict = ANY (ARRAY['pass'::text, 'fix'::text, 'reject'::text])))
);

--
-- Name: room_templates; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.room_templates (
    room_id uuid NOT NULL,
    template_id uuid NOT NULL,
    space_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: rooms; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.rooms (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    project_id uuid,
    kind text NOT NULL,
    name text NOT NULL,
    goal text DEFAULT ''::text NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    penpot_team_id uuid,
    penpot_project_id uuid,
    review_first boolean DEFAULT false NOT NULL,
    review_daily integer DEFAULT 20 NOT NULL,
    retro boolean DEFAULT true NOT NULL,
    site_id uuid,
    opened_by text DEFAULT 'owner'::text NOT NULL,
    opened_task_id uuid,
    CONSTRAINT rooms_code_project CHECK (((kind <> 'code'::text) OR (project_id IS NOT NULL))),
    CONSTRAINT rooms_goal_check CHECK ((char_length(goal) <= 500)),
    CONSTRAINT rooms_kind_check CHECK ((kind = ANY (ARRAY['blog'::text, 'design'::text, 'code'::text, 'browser'::text, 'video'::text]))),
    CONSTRAINT rooms_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT rooms_opened_by_check CHECK ((opened_by = ANY (ARRAY['owner'::text, 'agent'::text]))),
    CONSTRAINT rooms_penpot CHECK (((penpot_team_id IS NULL) = (penpot_project_id IS NULL))),
    CONSTRAINT rooms_review_daily CHECK (((review_daily >= 1) AND (review_daily <= 100))),
    CONSTRAINT rooms_site CHECK (((site_id IS NULL) OR (kind = 'browser'::text))),
    CONSTRAINT rooms_state_check CHECK ((state = ANY (ARRAY['active'::text, 'archived'::text])))
);

--
-- Name: suggestions; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.suggestions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    item_id uuid NOT NULL,
    base_n integer NOT NULL,
    body text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    by_kind text NOT NULL,
    by_id uuid,
    engine text,
    state text DEFAULT 'open'::text NOT NULL,
    accepted integer DEFAULT 0 NOT NULL,
    dropped integer DEFAULT 0 NOT NULL,
    closed_at timestamp with time zone,
    closed_by_kind text,
    closed_by_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    review_id uuid,
    CONSTRAINT suggestions_accepted_check CHECK ((accepted >= 0)),
    CONSTRAINT suggestions_base_n_check CHECK ((base_n >= 1)),
    CONSTRAINT suggestions_body_check CHECK ((char_length(body) <= 200000)),
    CONSTRAINT suggestions_by_kind_check CHECK ((by_kind = 'agent'::text)),
    CONSTRAINT suggestions_closed CHECK (((state = 'closed'::text) = (closed_at IS NOT NULL))),
    CONSTRAINT suggestions_closed_by CHECK (((closed_at IS NULL) = (closed_by_kind IS NULL))),
    CONSTRAINT suggestions_closed_by_kind_check CHECK ((closed_by_kind = 'owner'::text)),
    CONSTRAINT suggestions_dropped_check CHECK ((dropped >= 0)),
    CONSTRAINT suggestions_engine_check CHECK ((char_length(engine) <= 40)),
    CONSTRAINT suggestions_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT suggestions_state_check CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text])))
);

--
-- Name: template_proposals; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.template_proposals (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    template_id uuid NOT NULL,
    room_id uuid NOT NULL,
    task_id uuid,
    base_n integer NOT NULL,
    guide text NOT NULL,
    rules jsonb DEFAULT '{}'::jsonb NOT NULL,
    reason text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT template_proposals_base_n_check CHECK ((base_n >= 1)),
    CONSTRAINT template_proposals_decided CHECK (((state = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT template_proposals_guide_check CHECK ((char_length(guide) <= 8000)),
    CONSTRAINT template_proposals_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 1000))),
    CONSTRAINT template_proposals_rules_check CHECK ((octet_length((rules)::text) <= 20000)),
    CONSTRAINT template_proposals_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'accepted'::text, 'rejected'::text])))
);

--
-- Name: template_versions; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.template_versions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    template_id uuid NOT NULL,
    n integer NOT NULL,
    guide text DEFAULT ''::text NOT NULL,
    rules jsonb DEFAULT '{}'::jsonb NOT NULL,
    html text,
    css text,
    width integer,
    height integer,
    by_kind text NOT NULL,
    proposal_id uuid,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT template_versions_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'agent'::text]))),
    CONSTRAINT template_versions_css_check CHECK ((char_length(css) <= 50000)),
    CONSTRAINT template_versions_guide_check CHECK ((char_length(guide) <= 8000)),
    CONSTRAINT template_versions_height_check CHECK (((height >= 100) AND (height <= 4000))),
    CONSTRAINT template_versions_html_check CHECK ((char_length(html) <= 200000)),
    CONSTRAINT template_versions_n_check CHECK ((n >= 1)),
    CONSTRAINT template_versions_note_check CHECK ((char_length(note) <= 300)),
    CONSTRAINT template_versions_rules_check CHECK ((octet_length((rules)::text) <= 20000)),
    CONSTRAINT template_versions_width_check CHECK (((width >= 100) AND (width <= 4000)))
);

--
-- Name: templates; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.templates (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    project_id uuid,
    kind text NOT NULL,
    name text NOT NULL,
    last_n integer DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT templates_kind_check CHECK ((kind = ANY (ARRAY['post'::text, 'card'::text, 'screen'::text]))),
    CONSTRAINT templates_last_n_check CHECK ((last_n >= 0)),
    CONSTRAINT templates_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60)))
);

--
-- Name: version_checks; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.version_checks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    item_version_id uuid NOT NULL,
    template_version_id uuid NOT NULL,
    issues jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT version_checks_issues_check CHECK ((jsonb_typeof(issues) = 'array'::text))
);

--
-- Name: event_revisions event_revisions_number; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.event_revisions
    ADD CONSTRAINT event_revisions_number UNIQUE (event_id, revision);

--
-- Name: event_revisions event_revisions_pkey; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.event_revisions
    ADD CONSTRAINT event_revisions_pkey PRIMARY KEY (id);

--
-- Name: events events_pkey; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (id);

--
-- Name: events events_request; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.events
    ADD CONSTRAINT events_request UNIQUE (space_id, request_id);

--
-- Name: reminder_marks reminder_marks_pkey; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.reminder_marks
    ADD CONSTRAINT reminder_marks_pkey PRIMARY KEY (event_id, occurs_at, minutes);

--
-- Name: settings settings_feed_token_hash_key; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.settings
    ADD CONSTRAINT settings_feed_token_hash_key UNIQUE (feed_token_hash);

--
-- Name: settings settings_pkey; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (id);

--
-- Name: settings settings_space_id_key; Type: CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.settings
    ADD CONSTRAINT settings_space_id_key UNIQUE (space_id);

--
-- Name: brief_lines brief_lines_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.brief_lines
    ADD CONSTRAINT brief_lines_pkey PRIMARY KEY (id);

--
-- Name: card_pages card_pages_item_version_id_page_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.card_pages
    ADD CONSTRAINT card_pages_item_version_id_page_key UNIQUE (item_version_id, page);

--
-- Name: card_pages card_pages_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.card_pages
    ADD CONSTRAINT card_pages_pkey PRIMARY KEY (id);

--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);

--
-- Name: design_files design_files_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.design_files
    ADD CONSTRAINT design_files_pkey PRIMARY KEY (id);

--
-- Name: design_runs design_runs_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.design_runs
    ADD CONSTRAINT design_runs_pkey PRIMARY KEY (id);

--
-- Name: handoffs handoffs_once; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.handoffs
    ADD CONSTRAINT handoffs_once UNIQUE (item_version_id, to_room_id);

--
-- Name: handoffs handoffs_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.handoffs
    ADD CONSTRAINT handoffs_pkey PRIMARY KEY (id);

--
-- Name: handoffs handoffs_request; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.handoffs
    ADD CONSTRAINT handoffs_request UNIQUE (space_id, request_id);

--
-- Name: item_drafts item_drafts_item_id_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.item_drafts
    ADD CONSTRAINT item_drafts_item_id_key UNIQUE (item_id);

--
-- Name: item_drafts item_drafts_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.item_drafts
    ADD CONSTRAINT item_drafts_pkey PRIMARY KEY (id);

--
-- Name: item_versions item_versions_item_id_n_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.item_versions
    ADD CONSTRAINT item_versions_item_id_n_key UNIQUE (item_id, n);

--
-- Name: item_versions item_versions_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.item_versions
    ADD CONSTRAINT item_versions_pkey PRIMARY KEY (id);

--
-- Name: items items_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.items
    ADD CONSTRAINT items_pkey PRIMARY KEY (id);

--
-- Name: penpot_settings penpot_settings_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.penpot_settings
    ADD CONSTRAINT penpot_settings_pkey PRIMARY KEY (id);

--
-- Name: penpot_settings penpot_settings_space_id_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.penpot_settings
    ADD CONSTRAINT penpot_settings_space_id_key UNIQUE (space_id);

--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);

--
-- Name: room_templates room_templates_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_templates
    ADD CONSTRAINT room_templates_pkey PRIMARY KEY (room_id, template_id);

--
-- Name: rooms rooms_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.rooms
    ADD CONSTRAINT rooms_pkey PRIMARY KEY (id);

--
-- Name: suggestions suggestions_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.suggestions
    ADD CONSTRAINT suggestions_pkey PRIMARY KEY (id);

--
-- Name: template_proposals template_proposals_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_proposals
    ADD CONSTRAINT template_proposals_pkey PRIMARY KEY (id);

--
-- Name: template_proposals template_proposals_room_id_template_id_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_proposals
    ADD CONSTRAINT template_proposals_room_id_template_id_key UNIQUE (room_id, template_id);

--
-- Name: template_versions template_versions_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_versions
    ADD CONSTRAINT template_versions_pkey PRIMARY KEY (id);

--
-- Name: template_versions template_versions_template_id_n_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_versions
    ADD CONSTRAINT template_versions_template_id_n_key UNIQUE (template_id, n);

--
-- Name: templates templates_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.templates
    ADD CONSTRAINT templates_pkey PRIMARY KEY (id);

--
-- Name: version_checks version_checks_item_version_id_template_version_id_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.version_checks
    ADD CONSTRAINT version_checks_item_version_id_template_version_id_key UNIQUE (item_version_id, template_version_id);

--
-- Name: version_checks version_checks_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.version_checks
    ADD CONSTRAINT version_checks_pkey PRIMARY KEY (id);

--
-- Name: events_space_start; Type: INDEX; Schema: calendar; Owner: -
--

CREATE INDEX events_space_start ON calendar.events USING btree (space_id, starts_at) WHERE (deleted_at IS NULL);

--
-- Name: brief_lines_ended; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX brief_lines_ended ON workshop.brief_lines USING btree (room_id, ended_at DESC) WHERE (ended_at IS NOT NULL);

--
-- Name: brief_lines_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX brief_lines_room ON workshop.brief_lines USING btree (room_id, created_at) WHERE (ended_at IS NULL);

--
-- Name: comments_review; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX comments_review ON workshop.comments USING btree (review_id) WHERE (review_id IS NOT NULL);

--
-- Name: comments_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX comments_room ON workshop.comments USING btree (room_id, created_at);

--
-- Name: design_files_live; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX design_files_live ON workshop.design_files USING btree (item_id) WHERE (applied_at IS NULL);

--
-- Name: design_runs_item; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX design_runs_item ON workshop.design_runs USING btree (item_id, created_at DESC);

--
-- Name: design_runs_review; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX design_runs_review ON workshop.design_runs USING btree (review_id) WHERE (review_id IS NOT NULL);

--
-- Name: handoffs_from; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX handoffs_from ON workshop.handoffs USING btree (from_room_id, created_at DESC);

--
-- Name: handoffs_to; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX handoffs_to ON workshop.handoffs USING btree (to_room_id, created_at DESC);

--
-- Name: item_versions_member; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX item_versions_member ON workshop.item_versions USING btree (by_id) WHERE (by_kind = 'member'::text);

--
-- Name: items_penpot_file; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX items_penpot_file ON workshop.items USING btree (room_id, penpot_file_id) WHERE (penpot_file_id IS NOT NULL);

--
-- Name: items_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX items_room ON workshop.items USING btree (room_id, created_at);

--
-- Name: reviews_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX reviews_room ON workshop.reviews USING btree (room_id, created_at);

--
-- Name: reviews_version; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX reviews_version ON workshop.reviews USING btree (item_version_id);

--
-- Name: reviews_waiting; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX reviews_waiting ON workshop.reviews USING btree (created_at) WHERE (state = ANY (ARRAY['queued'::text, 'open'::text]));

--
-- Name: rooms_agent_opened; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX rooms_agent_opened ON workshop.rooms USING btree (space_id, created_at) WHERE (opened_by = 'agent'::text);

--
-- Name: rooms_opened_task; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX rooms_opened_task ON workshop.rooms USING btree (space_id, opened_task_id) WHERE (opened_task_id IS NOT NULL);

--
-- Name: rooms_space; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX rooms_space ON workshop.rooms USING btree (space_id, project_id, created_at DESC);

--
-- Name: suggestions_open; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX suggestions_open ON workshop.suggestions USING btree (item_id, created_at) WHERE (state = 'open'::text);

--
-- Name: suggestions_review; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX suggestions_review ON workshop.suggestions USING btree (review_id) WHERE (review_id IS NOT NULL);

--
-- Name: template_proposals_pending; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX template_proposals_pending ON workshop.template_proposals USING btree (space_id, created_at) WHERE (state = 'pending'::text);

--
-- Name: templates_space; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX templates_space ON workshop.templates USING btree (space_id, created_at);

--
-- Name: event_revisions event_revisions_append_only; Type: TRIGGER; Schema: calendar; Owner: -
--

CREATE TRIGGER event_revisions_append_only BEFORE DELETE OR UPDATE ON calendar.event_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: brief_lines brief_lines_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER brief_lines_fixed BEFORE UPDATE ON workshop.brief_lines FOR EACH ROW EXECUTE FUNCTION workshop.brief_lines_fixed();

--
-- Name: brief_lines brief_lines_no_delete; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER brief_lines_no_delete BEFORE DELETE ON workshop.brief_lines FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: card_pages card_pages_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER card_pages_fixed BEFORE DELETE OR UPDATE ON workshop.card_pages FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: design_runs design_runs_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER design_runs_fixed BEFORE DELETE OR UPDATE ON workshop.design_runs FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: handoffs handoffs_append_only; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER handoffs_append_only BEFORE DELETE OR UPDATE ON workshop.handoffs FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: item_versions item_versions_append_only; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER item_versions_append_only BEFORE DELETE OR UPDATE ON workshop.item_versions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: reviews reviews_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER reviews_fixed BEFORE UPDATE ON workshop.reviews FOR EACH ROW EXECUTE FUNCTION workshop.reviews_fixed();

--
-- Name: reviews reviews_no_delete; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER reviews_no_delete BEFORE DELETE ON workshop.reviews FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: rooms rooms_kind_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER rooms_kind_fixed BEFORE UPDATE ON workshop.rooms FOR EACH ROW EXECUTE FUNCTION workshop.room_kind_fixed();

--
-- Name: suggestions suggestions_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER suggestions_fixed BEFORE UPDATE ON workshop.suggestions FOR EACH ROW EXECUTE FUNCTION workshop.suggestions_fixed();

--
-- Name: suggestions suggestions_no_delete; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER suggestions_no_delete BEFORE DELETE ON workshop.suggestions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: template_versions template_versions_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER template_versions_fixed BEFORE DELETE OR UPDATE ON workshop.template_versions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: templates templates_kind_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER templates_kind_fixed BEFORE UPDATE ON workshop.templates FOR EACH ROW EXECUTE FUNCTION workshop.template_kind_fixed();

--
-- Name: version_checks version_checks_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER version_checks_fixed BEFORE DELETE OR UPDATE ON workshop.version_checks FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: event_revisions event_revisions_event_id_fkey; Type: FK CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.event_revisions
    ADD CONSTRAINT event_revisions_event_id_fkey FOREIGN KEY (event_id) REFERENCES calendar.events(id);

--
-- Name: reminder_marks reminder_marks_event_id_fkey; Type: FK CONSTRAINT; Schema: calendar; Owner: -
--

ALTER TABLE ONLY calendar.reminder_marks
    ADD CONSTRAINT reminder_marks_event_id_fkey FOREIGN KEY (event_id) REFERENCES calendar.events(id);

--
-- Name: brief_lines brief_lines_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.brief_lines
    ADD CONSTRAINT brief_lines_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: card_pages card_pages_item_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.card_pages
    ADD CONSTRAINT card_pages_item_version_id_fkey FOREIGN KEY (item_version_id) REFERENCES workshop.item_versions(id);

--
-- Name: comments comments_item_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.comments
    ADD CONSTRAINT comments_item_version_id_fkey FOREIGN KEY (item_version_id) REFERENCES workshop.item_versions(id);

--
-- Name: comments comments_review_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.comments
    ADD CONSTRAINT comments_review_id_fkey FOREIGN KEY (review_id) REFERENCES workshop.reviews(id);

--
-- Name: comments comments_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.comments
    ADD CONSTRAINT comments_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: design_files design_files_item_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.design_files
    ADD CONSTRAINT design_files_item_id_fkey FOREIGN KEY (item_id) REFERENCES workshop.items(id);

--
-- Name: design_files design_files_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.design_files
    ADD CONSTRAINT design_files_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: design_runs design_runs_item_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.design_runs
    ADD CONSTRAINT design_runs_item_id_fkey FOREIGN KEY (item_id) REFERENCES workshop.items(id);

--
-- Name: design_runs design_runs_review_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.design_runs
    ADD CONSTRAINT design_runs_review_id_fkey FOREIGN KEY (review_id) REFERENCES workshop.reviews(id);

--
-- Name: design_runs design_runs_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.design_runs
    ADD CONSTRAINT design_runs_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: handoffs handoffs_from_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.handoffs
    ADD CONSTRAINT handoffs_from_room_id_fkey FOREIGN KEY (from_room_id) REFERENCES workshop.rooms(id);

--
-- Name: handoffs handoffs_item_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.handoffs
    ADD CONSTRAINT handoffs_item_version_id_fkey FOREIGN KEY (item_version_id) REFERENCES workshop.item_versions(id);

--
-- Name: handoffs handoffs_to_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.handoffs
    ADD CONSTRAINT handoffs_to_room_id_fkey FOREIGN KEY (to_room_id) REFERENCES workshop.rooms(id);

--
-- Name: item_drafts item_drafts_item_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.item_drafts
    ADD CONSTRAINT item_drafts_item_id_fkey FOREIGN KEY (item_id) REFERENCES workshop.items(id);

--
-- Name: item_versions item_versions_item_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.item_versions
    ADD CONSTRAINT item_versions_item_id_fkey FOREIGN KEY (item_id) REFERENCES workshop.items(id);

--
-- Name: item_versions item_versions_template_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.item_versions
    ADD CONSTRAINT item_versions_template_version_id_fkey FOREIGN KEY (template_version_id) REFERENCES workshop.template_versions(id);

--
-- Name: items items_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.items
    ADD CONSTRAINT items_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: reviews reviews_item_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.reviews
    ADD CONSTRAINT reviews_item_id_fkey FOREIGN KEY (item_id) REFERENCES workshop.items(id);

--
-- Name: reviews reviews_item_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.reviews
    ADD CONSTRAINT reviews_item_version_id_fkey FOREIGN KEY (item_version_id) REFERENCES workshop.item_versions(id);

--
-- Name: reviews reviews_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.reviews
    ADD CONSTRAINT reviews_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: room_templates room_templates_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_templates
    ADD CONSTRAINT room_templates_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: room_templates room_templates_template_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_templates
    ADD CONSTRAINT room_templates_template_id_fkey FOREIGN KEY (template_id) REFERENCES workshop.templates(id);

--
-- Name: suggestions suggestions_item_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.suggestions
    ADD CONSTRAINT suggestions_item_id_fkey FOREIGN KEY (item_id) REFERENCES workshop.items(id);

--
-- Name: suggestions suggestions_review_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.suggestions
    ADD CONSTRAINT suggestions_review_id_fkey FOREIGN KEY (review_id) REFERENCES workshop.reviews(id);

--
-- Name: suggestions suggestions_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.suggestions
    ADD CONSTRAINT suggestions_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: template_proposals template_proposals_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_proposals
    ADD CONSTRAINT template_proposals_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: template_proposals template_proposals_template_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_proposals
    ADD CONSTRAINT template_proposals_template_id_fkey FOREIGN KEY (template_id) REFERENCES workshop.templates(id);

--
-- Name: template_versions template_versions_proposal_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_versions
    ADD CONSTRAINT template_versions_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES workshop.template_proposals(id);

--
-- Name: template_versions template_versions_template_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.template_versions
    ADD CONSTRAINT template_versions_template_id_fkey FOREIGN KEY (template_id) REFERENCES workshop.templates(id);

--
-- Name: version_checks version_checks_item_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.version_checks
    ADD CONSTRAINT version_checks_item_version_id_fkey FOREIGN KEY (item_version_id) REFERENCES workshop.item_versions(id);

--
-- Name: version_checks version_checks_template_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.version_checks
    ADD CONSTRAINT version_checks_template_version_id_fkey FOREIGN KEY (template_version_id) REFERENCES workshop.template_versions(id);

--

--

--
-- Name: oidc_codes; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.oidc_codes (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    code_hash text NOT NULL,
    client_id text NOT NULL,
    subject_kind text NOT NULL,
    subject_id uuid NOT NULL,
    redirect_uri text NOT NULL,
    nonce text,
    code_challenge text,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oidc_codes_subject_kind_check CHECK ((subject_kind = ANY (ARRAY['owner'::text, 'agent'::text])))
);

--
-- Name: oidc_keys; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.oidc_keys (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    kid text NOT NULL,
    private_ciphertext bytea NOT NULL,
    private_nonce bytea NOT NULL,
    public_jwk jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: error_marks; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.error_marks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid,
    fingerprint text NOT NULL,
    source text NOT NULL,
    place text NOT NULL,
    code text NOT NULL,
    message text NOT NULL,
    stack text DEFAULT ''::text NOT NULL,
    count integer DEFAULT 1 NOT NULL,
    round integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    settled_by text,
    settled_at timestamp with time zone,
    first_at timestamp with time zone DEFAULT now() NOT NULL,
    last_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT error_marks_code_check CHECK ((char_length(code) <= 80)),
    CONSTRAINT error_marks_count_check CHECK ((count >= 1)),
    CONSTRAINT error_marks_fingerprint_check CHECK ((fingerprint ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT error_marks_message_check CHECK ((char_length(message) <= 500)),
    CONSTRAINT error_marks_note_check CHECK ((char_length(note) <= 1000)),
    CONSTRAINT error_marks_place_check CHECK ((char_length(place) <= 200)),
    CONSTRAINT error_marks_round_check CHECK ((round >= 1)),
    CONSTRAINT error_marks_settled_by_check CHECK ((settled_by = ANY (ARRAY['owner'::text, 'agent'::text, 'system'::text]))),
    CONSTRAINT error_marks_source_check CHECK ((source = ANY (ARRAY['http'::text, 'mcp'::text, 'event'::text, 'task'::text]))),
    CONSTRAINT error_marks_stack_check CHECK ((char_length(stack) <= 4000)),
    CONSTRAINT error_marks_status_check CHECK ((status = ANY (ARRAY['open'::text, 'fixing'::text, 'fixed'::text, 'ignored'::text])))
);

--
-- Name: config_trials; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.config_trials (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    agent_id uuid,
    candidate text NOT NULL,
    current text DEFAULT ''::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    proposed_by text NOT NULL,
    source_task_id uuid,
    status text DEFAULT 'proposed'::text NOT NULL,
    cost_margin integer DEFAULT 20 NOT NULL,
    result jsonb DEFAULT '{}'::jsonb NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    started_at timestamp with time zone,
    pilot_started_at timestamp with time zone,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT config_trials_agent CHECK (((kind = ANY (ARRAY['prompt'::text, 'tool_text'::text])) = (agent_id IS NULL))),
    CONSTRAINT config_trials_candidate_check CHECK (((char_length(candidate) >= 1) AND (char_length(candidate) <= 120))),
    CONSTRAINT config_trials_cost_margin_check CHECK (((cost_margin >= 0) AND (cost_margin <= 200))),
    CONSTRAINT config_trials_current_check CHECK ((char_length(current) <= 120)),
    CONSTRAINT config_trials_decided CHECK (((status = ANY (ARRAY['adopted'::text, 'dropped'::text])) = (decided_at IS NOT NULL))),
    CONSTRAINT config_trials_kind_check CHECK ((kind = ANY (ARRAY['engine'::text, 'model'::text, 'connector'::text, 'prompt'::text, 'tool_text'::text]))),
    CONSTRAINT config_trials_note_check CHECK ((char_length(note) <= 300)),
    CONSTRAINT config_trials_proposed_by_check CHECK ((proposed_by = ANY (ARRAY['ai'::text, 'owner'::text]))),
    CONSTRAINT config_trials_reason_check CHECK ((char_length(reason) <= 500)),
    CONSTRAINT config_trials_result_check CHECK (((jsonb_typeof(result) = 'object'::text) AND (octet_length((result)::text) <= 8192))),
    CONSTRAINT config_trials_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'running'::text, 'piloting'::text, 'won'::text, 'adopted'::text, 'dropped'::text])))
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
    kind text DEFAULT 'other'::text NOT NULL,
    CONSTRAINT golden_tasks_criteria_check CHECK (((cardinality(criteria) >= 1) AND (cardinality(criteria) <= 8))),
    CONSTRAINT golden_tasks_instruction_check CHECK (((char_length(instruction) >= 1) AND (char_length(instruction) <= 20000))),
    CONSTRAINT golden_tasks_kind_check CHECK ((kind = ANY (ARRAY['plan'::text, 'design'::text, 'build'::text, 'write'::text, 'research'::text, 'other'::text]))),
    CONSTRAINT golden_tasks_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT golden_tasks_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'active'::text, 'retired'::text]))),
    CONSTRAINT golden_tasks_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);

--
-- Name: outside_agents; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.outside_agents (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    service text NOT NULL,
    api_connector_id uuid,
    external_tool_id uuid,
    site_id uuid,
    browser_on boolean DEFAULT false NOT NULL,
    private_refs boolean DEFAULT false NOT NULL,
    daily_max integer DEFAULT 20 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT outside_agents_browser_site CHECK (((NOT browser_on) OR (site_id IS NOT NULL))),
    CONSTRAINT outside_agents_daily_max_check CHECK (((daily_max >= 1) AND (daily_max <= 200))),
    CONSTRAINT outside_agents_service_check CHECK ((service = ANY (ARRAY['claude_duet'::text, 'chatgpt_dots'::text, 'gemini'::text, 'other'::text])))
);

--
-- Name: project_run_checks; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.project_run_checks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    run_id uuid NOT NULL,
    turn integer NOT NULL,
    results jsonb NOT NULL,
    passed integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT project_run_checks_passed_check CHECK ((passed >= 0)),
    CONSTRAINT project_run_checks_results_check CHECK ((jsonb_typeof(results) = 'array'::text)),
    CONSTRAINT project_run_checks_turn_check CHECK ((turn > 0))
);

--
-- Name: project_runs; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.project_runs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    project_id uuid NOT NULL,
    chat_id uuid NOT NULL,
    request_id text NOT NULL,
    goal text NOT NULL,
    done jsonb NOT NULL,
    budget jsonb NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    stop_reason text,
    turns integer DEFAULT 0 NOT NULL,
    best_passed integer DEFAULT 0 NOT NULL,
    stalled integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT project_runs_best_passed_check CHECK ((best_passed >= 0)),
    CONSTRAINT project_runs_budget_check CHECK ((jsonb_typeof(budget) = 'object'::text)),
    CONSTRAINT project_runs_done_check CHECK ((jsonb_typeof(done) = 'array'::text)),
    CONSTRAINT project_runs_goal_check CHECK (((char_length(goal) >= 1) AND (char_length(goal) <= 4000))),
    CONSTRAINT project_runs_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT project_runs_stalled_check CHECK ((stalled >= 0)),
    CONSTRAINT project_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'waiting_human'::text, 'passed'::text, 'stopped'::text]))),
    CONSTRAINT project_runs_stop_reason_check CHECK ((stop_reason = ANY (ARRAY['budget_hours'::text, 'budget_turns'::text, 'stall'::text, 'human'::text]))),
    CONSTRAINT project_runs_stopped CHECK (((status = 'stopped'::text) = (stop_reason IS NOT NULL))),
    CONSTRAINT project_runs_turns_check CHECK ((turns >= 0))
);

--
-- Name: project_tool_revisions; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.project_tool_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    tool_id uuid NOT NULL,
    revision integer NOT NULL,
    description text NOT NULL,
    run text NOT NULL,
    files jsonb NOT NULL,
    task_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT project_tool_revisions_files_check CHECK ((jsonb_typeof(files) = 'object'::text)),
    CONSTRAINT project_tool_revisions_revision_check CHECK ((revision > 0))
);

--
-- Name: project_tools; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.project_tools (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    project_id uuid NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    run text NOT NULL,
    files jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    made_by_task uuid NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT project_tools_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 300))),
    CONSTRAINT project_tools_files_check CHECK ((jsonb_typeof(files) = 'object'::text)),
    CONSTRAINT project_tools_name_check CHECK ((name ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text)),
    CONSTRAINT project_tools_revision_check CHECK ((revision > 0)),
    CONSTRAINT project_tools_run_check CHECK ((((char_length(run) >= 1) AND (char_length(run) <= 300)) AND (run !~ '[\r\n]'::text)))
);

--
-- Name: service_keys; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.service_keys (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    project_id uuid NOT NULL,
    label text NOT NULL,
    token_hash text NOT NULL,
    request_id text NOT NULL,
    webhook_url text,
    budget_micros bigint NOT NULL,
    concurrency integer DEFAULT 1 NOT NULL,
    queue_max integer DEFAULT 100 NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT service_keys_budget_micros_check CHECK (((budget_micros >= 0) AND (budget_micros <= 1000000000))),
    CONSTRAINT service_keys_concurrency_check CHECK (((concurrency >= 1) AND (concurrency <= 3))),
    CONSTRAINT service_keys_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 40))),
    CONSTRAINT service_keys_queue_max_check CHECK (((queue_max >= 1) AND (queue_max <= 500))),
    CONSTRAINT service_keys_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT service_keys_token_hash_check CHECK ((char_length(token_hash) = 64)),
    CONSTRAINT service_keys_webhook_url_check CHECK (((char_length(webhook_url) >= 9) AND (char_length(webhook_url) <= 500)))
);

--
-- Name: service_runs; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.service_runs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    key_id uuid NOT NULL,
    request_id text NOT NULL,
    body_hash text NOT NULL,
    label text,
    instruction text NOT NULL,
    input jsonb,
    format text DEFAULT 'text'::text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    chat_id uuid,
    result_text text,
    result_json jsonb,
    error text,
    cost_micros bigint,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    notified_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    done_when text[] DEFAULT '{}'::text[] NOT NULL,
    must_not text[] DEFAULT '{}'::text[] NOT NULL,
    output_schema jsonb,
    CONSTRAINT service_runs_body_hash_check CHECK ((char_length(body_hash) = 64)),
    CONSTRAINT service_runs_check CHECK (((output_schema IS NULL) OR (format = 'json'::text))),
    CONSTRAINT service_runs_done_when_check CHECK ((cardinality(done_when) <= 10)),
    CONSTRAINT service_runs_error_check CHECK ((char_length(error) <= 300)),
    CONSTRAINT service_runs_finished CHECK (((status = ANY (ARRAY['queued'::text, 'running'::text])) = (finished_at IS NULL))),
    CONSTRAINT service_runs_format_check CHECK ((format = ANY (ARRAY['text'::text, 'json'::text]))),
    CONSTRAINT service_runs_instruction_check CHECK (((char_length(instruction) >= 1) AND (char_length(instruction) <= 8000))),
    CONSTRAINT service_runs_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 60))),
    CONSTRAINT service_runs_must_not_check CHECK ((cardinality(must_not) <= 10)),
    CONSTRAINT service_runs_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT service_runs_running CHECK (((status <> 'running'::text) OR ((started_at IS NOT NULL) AND (chat_id IS NOT NULL)))),
    CONSTRAINT service_runs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text, 'expired'::text])))
);

--
-- Name: web_finds; Type: TABLE; Schema: task; Owner: -
--

CREATE TABLE task.web_finds (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    q text NOT NULL,
    conditions jsonb DEFAULT '[]'::jsonb NOT NULL,
    result jsonb,
    done_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    follows_id uuid,
    logins jsonb DEFAULT '[]'::jsonb NOT NULL,
    project_id uuid,
    CONSTRAINT web_finds_conditions_check CHECK ((jsonb_typeof(conditions) = 'array'::text)),
    CONSTRAINT web_finds_logins_check CHECK ((jsonb_typeof(logins) = 'array'::text)),
    CONSTRAINT web_finds_q_check CHECK (((char_length(q) >= 1) AND (char_length(q) <= 200))),
    CONSTRAINT web_finds_result_check CHECK (((result IS NULL) OR (jsonb_typeof(result) = 'object'::text)))
);

--
-- Name: oidc_codes oidc_codes_code_hash_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oidc_codes
    ADD CONSTRAINT oidc_codes_code_hash_key UNIQUE (code_hash);

--
-- Name: oidc_codes oidc_codes_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oidc_codes
    ADD CONSTRAINT oidc_codes_pkey PRIMARY KEY (id);

--
-- Name: oidc_keys oidc_keys_kid_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oidc_keys
    ADD CONSTRAINT oidc_keys_kid_key UNIQUE (kid);

--
-- Name: oidc_keys oidc_keys_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oidc_keys
    ADD CONSTRAINT oidc_keys_pkey PRIMARY KEY (id);

--
-- Name: error_marks error_marks_one; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.error_marks
    ADD CONSTRAINT error_marks_one UNIQUE NULLS NOT DISTINCT (space_id, fingerprint);

--
-- Name: error_marks error_marks_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.error_marks
    ADD CONSTRAINT error_marks_pkey PRIMARY KEY (id);

--
-- Name: config_trials config_trials_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.config_trials
    ADD CONSTRAINT config_trials_pkey PRIMARY KEY (id);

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
-- Name: outside_agents outside_agents_agent; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outside_agents
    ADD CONSTRAINT outside_agents_agent UNIQUE (agent_id);

--
-- Name: outside_agents outside_agents_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outside_agents
    ADD CONSTRAINT outside_agents_pkey PRIMARY KEY (id);

--
-- Name: project_run_checks project_run_checks_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_run_checks
    ADD CONSTRAINT project_run_checks_pkey PRIMARY KEY (id);

--
-- Name: project_run_checks project_run_checks_turn; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_run_checks
    ADD CONSTRAINT project_run_checks_turn UNIQUE (run_id, turn);

--
-- Name: project_runs project_runs_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_runs
    ADD CONSTRAINT project_runs_pkey PRIMARY KEY (id);

--
-- Name: project_runs project_runs_request; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_runs
    ADD CONSTRAINT project_runs_request UNIQUE (space_id, request_id);

--
-- Name: project_tool_revisions project_tool_revisions_number; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_tool_revisions
    ADD CONSTRAINT project_tool_revisions_number UNIQUE (tool_id, revision);

--
-- Name: project_tool_revisions project_tool_revisions_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_tool_revisions
    ADD CONSTRAINT project_tool_revisions_pkey PRIMARY KEY (id);

--
-- Name: project_tools project_tools_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_tools
    ADD CONSTRAINT project_tools_pkey PRIMARY KEY (id);

--
-- Name: service_keys service_keys_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.service_keys
    ADD CONSTRAINT service_keys_pkey PRIMARY KEY (id);

--
-- Name: service_runs service_runs_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.service_runs
    ADD CONSTRAINT service_runs_pkey PRIMARY KEY (id);

--
-- Name: web_finds web_finds_pkey; Type: CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.web_finds
    ADD CONSTRAINT web_finds_pkey PRIMARY KEY (id);

--
-- Name: oidc_codes_expires; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX oidc_codes_expires ON account.oidc_codes USING btree (expires_at);

--
-- Name: error_marks_status; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX error_marks_status ON platform.error_marks USING btree (status, last_at DESC);

--
-- Name: config_trials_live; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX config_trials_live ON task.config_trials USING btree (space_id) WHERE (status = ANY (ARRAY['running'::text, 'piloting'::text]));

--
-- Name: config_trials_open; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX config_trials_open ON task.config_trials USING btree (space_id, kind, COALESCE(agent_id, '00000000-0000-0000-0000-000000000000'::uuid), candidate) WHERE (status = ANY (ARRAY['proposed'::text, 'running'::text, 'piloting'::text, 'won'::text]));

--
-- Name: config_trials_space; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX config_trials_space ON task.config_trials USING btree (space_id, created_at DESC);

--
-- Name: golden_tasks_kind; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX golden_tasks_kind ON task.golden_tasks USING btree (space_id, kind) WHERE (status = 'active'::text);

--
-- Name: golden_tasks_space_idx; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX golden_tasks_space_idx ON task.golden_tasks USING btree (space_id, status);

--
-- Name: outside_agents_space; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX outside_agents_space ON task.outside_agents USING btree (space_id);

--
-- Name: project_runs_chat; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX project_runs_chat ON task.project_runs USING btree (chat_id);

--
-- Name: project_runs_one_open; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX project_runs_one_open ON task.project_runs USING btree (project_id) WHERE (status = ANY (ARRAY['running'::text, 'waiting_human'::text]));

--
-- Name: project_tools_name; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX project_tools_name ON task.project_tools USING btree (project_id, name) WHERE (deleted_at IS NULL);

--
-- Name: project_tools_project; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX project_tools_project ON task.project_tools USING btree (project_id) WHERE (deleted_at IS NULL);

--
-- Name: service_keys_once; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX service_keys_once ON task.service_keys USING btree (space_id, request_id);

--
-- Name: service_keys_project; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX service_keys_project ON task.service_keys USING btree (project_id) WHERE (revoked_at IS NULL);

--
-- Name: service_keys_token; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX service_keys_token ON task.service_keys USING btree (token_hash);

--
-- Name: service_runs_chat; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX service_runs_chat ON task.service_runs USING btree (chat_id) WHERE (chat_id IS NOT NULL);

--
-- Name: service_runs_once; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX service_runs_once ON task.service_runs USING btree (key_id, request_id);

--
-- Name: service_runs_queue; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX service_runs_queue ON task.service_runs USING btree (key_id, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));

--
-- Name: web_finds_follows; Type: INDEX; Schema: task; Owner: -
--

CREATE UNIQUE INDEX web_finds_follows ON task.web_finds USING btree (follows_id) WHERE (follows_id IS NOT NULL);

--
-- Name: web_finds_space; Type: INDEX; Schema: task; Owner: -
--

CREATE INDEX web_finds_space ON task.web_finds USING btree (space_id, id DESC);

--
-- Name: project_run_checks project_run_checks_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER project_run_checks_append_only BEFORE DELETE OR UPDATE ON task.project_run_checks FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: project_tool_revisions project_tool_revisions_append_only; Type: TRIGGER; Schema: task; Owner: -
--

CREATE TRIGGER project_tool_revisions_append_only BEFORE DELETE OR UPDATE ON task.project_tool_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: oidc_codes oidc_codes_space_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.oidc_codes
    ADD CONSTRAINT oidc_codes_space_id_fkey FOREIGN KEY (space_id) REFERENCES account.spaces(id);

--
-- Name: config_trials config_trials_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.config_trials
    ADD CONSTRAINT config_trials_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: config_trials config_trials_source_task_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.config_trials
    ADD CONSTRAINT config_trials_source_task_id_fkey FOREIGN KEY (source_task_id) REFERENCES task.tasks(id);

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
-- Name: outside_agents outside_agents_agent_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outside_agents
    ADD CONSTRAINT outside_agents_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES task.agents(id);

--
-- Name: outside_agents outside_agents_api_connector_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outside_agents
    ADD CONSTRAINT outside_agents_api_connector_id_fkey FOREIGN KEY (api_connector_id) REFERENCES task.api_connectors(id) ON DELETE SET NULL;

--
-- Name: outside_agents outside_agents_external_tool_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.outside_agents
    ADD CONSTRAINT outside_agents_external_tool_id_fkey FOREIGN KEY (external_tool_id) REFERENCES task.external_tools(id) ON DELETE SET NULL;

--
-- Name: project_run_checks project_run_checks_run_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_run_checks
    ADD CONSTRAINT project_run_checks_run_id_fkey FOREIGN KEY (run_id) REFERENCES task.project_runs(id);

--
-- Name: project_runs project_runs_chat_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_runs
    ADD CONSTRAINT project_runs_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES task.chats(id);

--
-- Name: project_runs project_runs_project_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_runs
    ADD CONSTRAINT project_runs_project_id_fkey FOREIGN KEY (project_id) REFERENCES task.projects(id);

--
-- Name: project_tool_revisions project_tool_revisions_tool_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_tool_revisions
    ADD CONSTRAINT project_tool_revisions_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES task.project_tools(id);

--
-- Name: project_tools project_tools_project_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.project_tools
    ADD CONSTRAINT project_tools_project_id_fkey FOREIGN KEY (project_id) REFERENCES task.projects(id);

--
-- Name: service_keys service_keys_project_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.service_keys
    ADD CONSTRAINT service_keys_project_id_fkey FOREIGN KEY (project_id) REFERENCES task.projects(id);

--
-- Name: service_runs service_runs_chat_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.service_runs
    ADD CONSTRAINT service_runs_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES task.chats(id);

--
-- Name: service_runs service_runs_key_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.service_runs
    ADD CONSTRAINT service_runs_key_id_fkey FOREIGN KEY (key_id) REFERENCES task.service_keys(id);

--
-- Name: web_finds web_finds_follows_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.web_finds
    ADD CONSTRAINT web_finds_follows_id_fkey FOREIGN KEY (follows_id) REFERENCES task.web_finds(id);

--
-- Name: web_finds web_finds_project_id_fkey; Type: FK CONSTRAINT; Schema: task; Owner: -
--

ALTER TABLE ONLY task.web_finds
    ADD CONSTRAINT web_finds_project_id_fkey FOREIGN KEY (project_id) REFERENCES task.projects(id);

--

ALTER TABLE task.projects ADD COLUMN self_fix boolean DEFAULT false NOT NULL;
CREATE UNIQUE INDEX projects_self_fix ON task.projects USING btree (space_id) WHERE (self_fix AND (archived_at IS NULL));
ALTER TABLE task.work_items ADD COLUMN room_id uuid;
CREATE UNIQUE INDEX work_items_room ON task.work_items USING btree (room_id) WHERE (room_id IS NOT NULL);
ALTER TABLE task.schedules ADD COLUMN room_id uuid;
ALTER TABLE task.chats ADD COLUMN room_id uuid;
ALTER TABLE task.chats ADD COLUMN service_key_id uuid;
ALTER TABLE ONLY task.chats
    ADD CONSTRAINT chats_service_key_id_fkey FOREIGN KEY (service_key_id) REFERENCES task.service_keys(id);
