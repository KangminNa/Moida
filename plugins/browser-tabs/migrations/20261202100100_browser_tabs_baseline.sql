-- migrate:up
-- Moida 2 새 기준 마이그레이션 (2026-12-02, D2): 기능 패키지 browser-tabs의 그전 마이그레이션을 이 하나로 합쳤다 (git 기록에 그전 파일).
-- 이미 깔린 Moida는 새로 설치 → 복원으로 옮긴다

--
-- PostgreSQL database dump
--

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET LOCAL check_function_bodies = false;

--
-- Name: browser_tabs; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA browser_tabs;

--
-- Name: forbid_update(); Type: FUNCTION; Schema: browser_tabs; Owner: -
--

CREATE FUNCTION browser_tabs.forbid_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '사이트 도구의 버전은 고치지 않아요 (새 버전을 더해요)';
END;
$$;

--
-- Name: browse_seen; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.browse_seen (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    site_id uuid NOT NULL,
    task_id uuid NOT NULL,
    key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT browse_seen_key_check CHECK ((key ~ '^[0-9a-f]{64}$'::text))
);

--
-- Name: click_plans; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.click_plans (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    site_id uuid NOT NULL,
    page_url text NOT NULL,
    summary text NOT NULL,
    max_clicks integer NOT NULL,
    used integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'held'::text NOT NULL,
    approval_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT click_plans_check CHECK (((used >= 0) AND (used <= max_clicks))),
    CONSTRAINT click_plans_max_clicks_check CHECK (((max_clicks >= 1) AND (max_clicks <= 50))),
    CONSTRAINT click_plans_page_url_check CHECK (((page_url ~ '^https?://'::text) AND (char_length(page_url) <= 2000))),
    CONSTRAINT click_plans_status_check CHECK ((status = ANY (ARRAY['held'::text, 'approved'::text, 'closed'::text, 'dropped'::text]))),
    CONSTRAINT click_plans_summary_check CHECK (((char_length(summary) >= 1) AND (char_length(summary) <= 300)))
);

--
-- Name: clicks; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.clicks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    site_id uuid NOT NULL,
    runner_id uuid,
    tab_id text,
    page_url text NOT NULL,
    page_title text DEFAULT ''::text NOT NULL,
    role text NOT NULL,
    name text NOT NULL,
    nth integer DEFAULT 0 NOT NULL,
    box jsonb,
    fingerprint text,
    note text,
    status text DEFAULT 'held'::text NOT NULL,
    approval_id uuid,
    reason text,
    after_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    clicked_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    plan_id uuid,
    checks text[] DEFAULT '{}'::text[] NOT NULL,
    confirm_state text,
    confirm_ref text,
    confirm_title text,
    human_fields text[] DEFAULT '{}'::text[] NOT NULL,
    files jsonb,
    CONSTRAINT clicks_after_url_check CHECK ((char_length(after_url) <= 2000)),
    CONSTRAINT clicks_checks_check CHECK ((cardinality(checks) <= 5)),
    CONSTRAINT clicks_confirm_ref_check CHECK ((char_length(confirm_ref) <= 40)),
    CONSTRAINT clicks_confirm_state_check CHECK ((confirm_state = ANY (ARRAY['auth'::text, 'done'::text]))),
    CONSTRAINT clicks_confirm_title_check CHECK ((char_length(confirm_title) <= 100)),
    CONSTRAINT clicks_files_check CHECK (((files IS NULL) OR ((jsonb_typeof(files) = 'array'::text) AND ((jsonb_array_length(files) >= 1) AND (jsonb_array_length(files) <= 10))))),
    CONSTRAINT clicks_fingerprint_check CHECK ((fingerprint ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT clicks_held_fields CHECK (((plan_id IS NOT NULL) OR ((runner_id IS NOT NULL) AND (tab_id IS NOT NULL) AND (box IS NOT NULL) AND (fingerprint IS NOT NULL)))),
    CONSTRAINT clicks_human_fields_check CHECK ((cardinality(human_fields) <= 5)),
    CONSTRAINT clicks_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT clicks_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT clicks_nth_check CHECK (((nth >= 0) AND (nth <= 50))),
    CONSTRAINT clicks_page_title_check CHECK ((char_length(page_title) <= 300)),
    CONSTRAINT clicks_page_url_check CHECK (((page_url ~ '^https?://'::text) AND (char_length(page_url) <= 2000))),
    CONSTRAINT clicks_reason_check CHECK ((char_length(reason) <= 500)),
    CONSTRAINT clicks_requested_in_plan CHECK (((status <> 'requested'::text) OR (plan_id IS NOT NULL))),
    CONSTRAINT clicks_role_check CHECK ((role ~ '^[a-z]{1,40}$'::text)),
    CONSTRAINT clicks_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'held'::text, 'approved'::text, 'clicking'::text, 'clicked'::text, 'changed'::text, 'unknown'::text, 'dropped'::text, 'manual'::text]))),
    CONSTRAINT clicks_tab_id_check CHECK ((tab_id ~ '^[A-Za-z0-9]{1,64}$'::text))
);

--
-- Name: endpoints; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.endpoints (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    site_id uuid NOT NULL,
    method text NOT NULL,
    origin text NOT NULL,
    path text NOT NULL,
    query text[] DEFAULT '{}'::text[] NOT NULL,
    body jsonb,
    response jsonb,
    status integer DEFAULT 0 NOT NULL,
    content_type text DEFAULT ''::text NOT NULL,
    seen integer DEFAULT 1 NOT NULL,
    last_task_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT endpoints_content_type_check CHECK ((char_length(content_type) <= 100)),
    CONSTRAINT endpoints_method_check CHECK ((method ~ '^[A-Z]{3,7}$'::text)),
    CONSTRAINT endpoints_origin_check CHECK ((origin ~ '^https?://[a-z0-9.-]+(:\d{1,5})?$'::text)),
    CONSTRAINT endpoints_path_check CHECK (((path ~ '^/'::text) AND (char_length(path) <= 300))),
    CONSTRAINT endpoints_seen_check CHECK ((seen >= 1)),
    CONSTRAINT endpoints_status_check CHECK (((status >= 0) AND (status <= 999)))
);

--
-- Name: helps; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.helps (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    site_id uuid NOT NULL,
    page_url text NOT NULL,
    tab_id text DEFAULT ''::text NOT NULL,
    reason text NOT NULL,
    ask text,
    status text DEFAULT 'waiting'::text NOT NULL,
    approval_id uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT helps_ask_check CHECK (((ask IS NULL) OR ((char_length(ask) >= 1) AND (char_length(ask) <= 300)))),
    CONSTRAINT helps_page_url_check CHECK (((char_length(page_url) >= 1) AND (char_length(page_url) <= 2000))),
    CONSTRAINT helps_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 200))),
    CONSTRAINT helps_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'continued'::text, 'finished'::text, 'closed'::text]))),
    CONSTRAINT helps_tab_id_check CHECK ((char_length(tab_id) <= 100)),
    CONSTRAINT helps_version_check CHECK ((version >= 1))
);

--
-- Name: integration_reviews; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.integration_reviews (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    integration_id uuid NOT NULL,
    seq integer NOT NULL,
    reviewer_id uuid NOT NULL,
    verdict text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT integration_reviews_notes_check CHECK ((char_length(notes) <= 2000)),
    CONSTRAINT integration_reviews_seq_check CHECK ((seq > 0)),
    CONSTRAINT integration_reviews_verdict_check CHECK ((verdict = ANY (ARRAY['pass'::text, 'fix'::text])))
);

--
-- Name: integration_revisions; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.integration_revisions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    integration_id uuid NOT NULL,
    seq integer NOT NULL,
    input_schema jsonb NOT NULL,
    output_schema jsonb NOT NULL,
    code text NOT NULL,
    tests jsonb NOT NULL,
    passed integer NOT NULL,
    total integer NOT NULL,
    build_task_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT integration_revisions_check CHECK ((total >= passed)),
    CONSTRAINT integration_revisions_code_check CHECK (((char_length(code) >= 1) AND (char_length(code) <= 32000))),
    CONSTRAINT integration_revisions_input_schema_check CHECK ((jsonb_typeof(input_schema) = 'object'::text)),
    CONSTRAINT integration_revisions_output_schema_check CHECK ((jsonb_typeof(output_schema) = 'object'::text)),
    CONSTRAINT integration_revisions_passed_check CHECK ((passed >= 0)),
    CONSTRAINT integration_revisions_seq_check CHECK ((seq > 0)),
    CONSTRAINT integration_revisions_tests_check CHECK ((jsonb_typeof(tests) = 'array'::text))
);

--
-- Name: integrations; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.integrations (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    site_id uuid NOT NULL,
    name text NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    hint text DEFAULT ''::text NOT NULL,
    agent_id uuid,
    status text DEFAULT 'building'::text NOT NULL,
    live_seq integer,
    draft_seq integer,
    build_task_id uuid,
    fail_streak integer DEFAULT 0 NOT NULL,
    runs_ok integer DEFAULT 0 NOT NULL,
    runs_failed integer DEFAULT 0 NOT NULL,
    last_run_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    mode text DEFAULT 'read'::text NOT NULL,
    reviewer_id uuid,
    repaired_at timestamp with time zone,
    CONSTRAINT integrations_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 300))),
    CONSTRAINT integrations_draft_seq_check CHECK ((draft_seq > 0)),
    CONSTRAINT integrations_fail_streak_check CHECK ((fail_streak >= 0)),
    CONSTRAINT integrations_hint_check CHECK ((char_length(hint) <= 4000)),
    CONSTRAINT integrations_last_error_check CHECK ((char_length(last_error) <= 500)),
    CONSTRAINT integrations_live_seq_check CHECK ((live_seq > 0)),
    CONSTRAINT integrations_mode_check CHECK ((mode = ANY (ARRAY['read'::text, 'write'::text]))),
    CONSTRAINT integrations_name_check CHECK ((name ~ '^[a-z][a-z0-9_]{1,39}$'::text)),
    CONSTRAINT integrations_on_has_live CHECK (((status <> 'on'::text) OR (live_seq IS NOT NULL))),
    CONSTRAINT integrations_review_has_draft CHECK (((status <> 'review'::text) OR (draft_seq IS NOT NULL))),
    CONSTRAINT integrations_runs_failed_check CHECK ((runs_failed >= 0)),
    CONSTRAINT integrations_runs_ok_check CHECK ((runs_ok >= 0)),
    CONSTRAINT integrations_status_check CHECK ((status = ANY (ARRAY['building'::text, 'reviewing'::text, 'review'::text, 'on'::text, 'broken'::text, 'off'::text]))),
    CONSTRAINT integrations_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 60))),
    CONSTRAINT integrations_write_has_reviewer CHECK (((mode <> 'write'::text) OR (reviewer_id IS NOT NULL)))
);

--
-- Name: reads; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.reads (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    url text NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    title text,
    body text,
    error text,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    agent_id uuid,
    request_id text,
    want_shot boolean DEFAULT false NOT NULL,
    shot bytea,
    CONSTRAINT reads_request_id_check CHECK ((char_length(request_id) <= 300)),
    CONSTRAINT reads_shot_check CHECK ((octet_length(shot) <= 286720)),
    CONSTRAINT reads_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT reads_url_check CHECK (((url ~ '^https?://'::text) AND (char_length(url) <= 2000)))
);

--
-- Name: runs; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.runs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    integration_id uuid NOT NULL,
    seq integer NOT NULL,
    agent_id uuid NOT NULL,
    request_id text NOT NULL,
    input jsonb NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    output jsonb,
    error text,
    error_kind text,
    runner_id uuid,
    tries integer DEFAULT 0 NOT NULL,
    ms integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    approval_id uuid,
    CONSTRAINT runs_done_has_output CHECK (((status <> 'done'::text) OR (output IS NOT NULL))),
    CONSTRAINT runs_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT runs_error_kind_check CHECK ((error_kind = ANY (ARRAY['login'::text, 'timeout'::text, 'shape'::text, 'code'::text, 'lost'::text, 'off'::text]))),
    CONSTRAINT runs_failed_has_error CHECK (((status <> 'failed'::text) OR (error IS NOT NULL))),
    CONSTRAINT runs_ms_check CHECK ((ms >= 0)),
    CONSTRAINT runs_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT runs_seq_check CHECK ((seq > 0)),
    CONSTRAINT runs_status_check CHECK ((status = ANY (ARRAY['held'::text, 'queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'dropped'::text, 'unknown'::text]))),
    CONSTRAINT runs_tries_check CHECK ((tries >= 0))
);

--
-- Name: shots; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.shots (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    task_id uuid NOT NULL,
    click_id uuid,
    kind text NOT NULL,
    seq integer NOT NULL,
    url text DEFAULT ''::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    image bytea NOT NULL,
    mime text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shots_image_check CHECK (((octet_length(image) >= 1) AND (octet_length(image) <= 307200))),
    CONSTRAINT shots_kind_check CHECK ((kind = ANY (ARRAY['step'::text, 'login'::text, 'before'::text, 'after'::text, 'changed'::text, 'help'::text]))),
    CONSTRAINT shots_mime_check CHECK ((mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text]))),
    CONSTRAINT shots_seq_check CHECK ((seq >= 1)),
    CONSTRAINT shots_title_check CHECK ((char_length(title) <= 300)),
    CONSTRAINT shots_url_check CHECK ((char_length(url) <= 2000))
);

--
-- Name: sites; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.sites (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    start_url text NOT NULL,
    origins text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    login_needed_at timestamp with time zone,
    login_form jsonb,
    trusted_at timestamp with time zone,
    api_build_at timestamp with time zone,
    asked_origins text[] DEFAULT '{}'::text[] NOT NULL,
    origins_approval_id uuid,
    CONSTRAINT sites_asked_origins_check CHECK ((cardinality(asked_origins) <= 10)),
    CONSTRAINT sites_login_form_check CHECK (((login_form IS NULL) OR (jsonb_typeof(login_form) = 'object'::text))),
    CONSTRAINT sites_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT sites_origins_check CHECK (((cardinality(origins) >= 1) AND (cardinality(origins) <= 10))),
    CONSTRAINT sites_start_url_check CHECK (((start_url ~ '^https?://'::text) AND (char_length(start_url) <= 2000)))
);

--
-- Name: suggestions; Type: TABLE; Schema: browser_tabs; Owner: -
--

CREATE TABLE browser_tabs.suggestions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    site_id uuid NOT NULL,
    key text NOT NULL,
    count integer NOT NULL,
    sample text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    integration_id uuid,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    failed_at timestamp with time zone,
    fail_reason text DEFAULT ''::text NOT NULL,
    CONSTRAINT suggestions_count_check CHECK ((count > 0)),
    CONSTRAINT suggestions_fail_reason_check CHECK ((char_length(fail_reason) <= 300)),
    CONSTRAINT suggestions_key_check CHECK ((key ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT suggestions_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT suggestions_sample_check CHECK (((char_length(sample) >= 1) AND (char_length(sample) <= 500))),
    CONSTRAINT suggestions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'dismissed'::text, 'made'::text, 'failed'::text])))
);

--
-- Name: browse_seen browse_seen_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.browse_seen
    ADD CONSTRAINT browse_seen_pkey PRIMARY KEY (id);

--
-- Name: browse_seen browse_seen_task; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.browse_seen
    ADD CONSTRAINT browse_seen_task UNIQUE (task_id);

--
-- Name: click_plans click_plans_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.click_plans
    ADD CONSTRAINT click_plans_pkey PRIMARY KEY (id);

--
-- Name: clicks clicks_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.clicks
    ADD CONSTRAINT clicks_pkey PRIMARY KEY (id);

--
-- Name: endpoints endpoints_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.endpoints
    ADD CONSTRAINT endpoints_pkey PRIMARY KEY (id);

--
-- Name: endpoints endpoints_site_id_method_origin_path_key; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.endpoints
    ADD CONSTRAINT endpoints_site_id_method_origin_path_key UNIQUE (site_id, method, origin, path);

--
-- Name: helps helps_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.helps
    ADD CONSTRAINT helps_pkey PRIMARY KEY (id);

--
-- Name: integration_reviews integration_reviews_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integration_reviews
    ADD CONSTRAINT integration_reviews_pkey PRIMARY KEY (id);

--
-- Name: integration_reviews integration_reviews_seq; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integration_reviews
    ADD CONSTRAINT integration_reviews_seq UNIQUE (integration_id, seq);

--
-- Name: integration_revisions integration_revisions_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integration_revisions
    ADD CONSTRAINT integration_revisions_pkey PRIMARY KEY (id);

--
-- Name: integration_revisions integration_revisions_seq; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integration_revisions
    ADD CONSTRAINT integration_revisions_seq UNIQUE (integration_id, seq);

--
-- Name: integrations integrations_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integrations
    ADD CONSTRAINT integrations_pkey PRIMARY KEY (id);

--
-- Name: integrations integrations_space_name; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integrations
    ADD CONSTRAINT integrations_space_name UNIQUE (space_id, name);

--
-- Name: reads reads_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.reads
    ADD CONSTRAINT reads_pkey PRIMARY KEY (id);

--
-- Name: runs runs_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.runs
    ADD CONSTRAINT runs_pkey PRIMARY KEY (id);

--
-- Name: runs runs_request; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.runs
    ADD CONSTRAINT runs_request UNIQUE (space_id, request_id);

--
-- Name: shots shots_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.shots
    ADD CONSTRAINT shots_pkey PRIMARY KEY (id);

--
-- Name: shots shots_task_id_seq_key; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.shots
    ADD CONSTRAINT shots_task_id_seq_key UNIQUE (task_id, seq);

--
-- Name: sites sites_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.sites
    ADD CONSTRAINT sites_pkey PRIMARY KEY (id);

--
-- Name: suggestions suggestions_pkey; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.suggestions
    ADD CONSTRAINT suggestions_pkey PRIMARY KEY (id);

--
-- Name: suggestions suggestions_site_key; Type: CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.suggestions
    ADD CONSTRAINT suggestions_site_key UNIQUE (site_id, key);

--
-- Name: browse_seen_site_key; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX browse_seen_site_key ON browser_tabs.browse_seen USING btree (site_id, key, created_at);

--
-- Name: click_plans_open_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE UNIQUE INDEX click_plans_open_idx ON browser_tabs.click_plans USING btree (task_id) WHERE (status = ANY (ARRAY['held'::text, 'approved'::text]));

--
-- Name: click_plans_space_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX click_plans_space_idx ON browser_tabs.click_plans USING btree (space_id, id DESC);

--
-- Name: clicks_open_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE UNIQUE INDEX clicks_open_idx ON browser_tabs.clicks USING btree (task_id) WHERE (status = ANY (ARRAY['requested'::text, 'held'::text, 'approved'::text, 'clicking'::text]));

--
-- Name: clicks_plan_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX clicks_plan_idx ON browser_tabs.clicks USING btree (plan_id) WHERE (plan_id IS NOT NULL);

--
-- Name: clicks_runner_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX clicks_runner_idx ON browser_tabs.clicks USING btree (runner_id, id) WHERE (status = ANY (ARRAY['approved'::text, 'clicking'::text]));

--
-- Name: clicks_space_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX clicks_space_idx ON browser_tabs.clicks USING btree (space_id, id DESC);

--
-- Name: helps_task_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX helps_task_idx ON browser_tabs.helps USING btree (task_id, id);

--
-- Name: integrations_site; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX integrations_site ON browser_tabs.integrations USING btree (site_id);

--
-- Name: reads_pending_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX reads_pending_idx ON browser_tabs.reads USING btree (space_id, id) WHERE (status = 'requested'::text);

--
-- Name: reads_request_key; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE UNIQUE INDEX reads_request_key ON browser_tabs.reads USING btree (space_id, request_id) WHERE (request_id IS NOT NULL);

--
-- Name: reads_space_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX reads_space_idx ON browser_tabs.reads USING btree (space_id, id DESC);

--
-- Name: runs_integration; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX runs_integration ON browser_tabs.runs USING btree (integration_id, id);

--
-- Name: runs_waiting; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX runs_waiting ON browser_tabs.runs USING btree (space_id, id) WHERE (status = ANY (ARRAY['held'::text, 'queued'::text, 'running'::text]));

--
-- Name: shots_click_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX shots_click_idx ON browser_tabs.shots USING btree (click_id) WHERE (click_id IS NOT NULL);

--
-- Name: shots_step_age_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX shots_step_age_idx ON browser_tabs.shots USING btree (space_id, created_at) WHERE (kind = 'step'::text);

--
-- Name: sites_space_idx; Type: INDEX; Schema: browser_tabs; Owner: -
--

CREATE INDEX sites_space_idx ON browser_tabs.sites USING btree (space_id, id DESC);

--
-- Name: integration_reviews integration_reviews_no_update; Type: TRIGGER; Schema: browser_tabs; Owner: -
--

CREATE TRIGGER integration_reviews_no_update BEFORE UPDATE ON browser_tabs.integration_reviews FOR EACH ROW EXECUTE FUNCTION browser_tabs.forbid_update();

--
-- Name: integration_revisions integration_revisions_no_update; Type: TRIGGER; Schema: browser_tabs; Owner: -
--

CREATE TRIGGER integration_revisions_no_update BEFORE UPDATE ON browser_tabs.integration_revisions FOR EACH ROW EXECUTE FUNCTION browser_tabs.forbid_update();

--
-- Name: browse_seen browse_seen_site_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.browse_seen
    ADD CONSTRAINT browse_seen_site_id_fkey FOREIGN KEY (site_id) REFERENCES browser_tabs.sites(id) ON DELETE CASCADE;

--
-- Name: clicks clicks_plan_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.clicks
    ADD CONSTRAINT clicks_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES browser_tabs.click_plans(id) ON DELETE CASCADE;

--
-- Name: endpoints endpoints_site_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.endpoints
    ADD CONSTRAINT endpoints_site_id_fkey FOREIGN KEY (site_id) REFERENCES browser_tabs.sites(id) ON DELETE CASCADE;

--
-- Name: helps helps_site_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.helps
    ADD CONSTRAINT helps_site_id_fkey FOREIGN KEY (site_id) REFERENCES browser_tabs.sites(id) ON DELETE CASCADE;

--
-- Name: integration_reviews integration_reviews_integration_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integration_reviews
    ADD CONSTRAINT integration_reviews_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES browser_tabs.integrations(id) ON DELETE CASCADE;

--
-- Name: integration_revisions integration_revisions_integration_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integration_revisions
    ADD CONSTRAINT integration_revisions_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES browser_tabs.integrations(id) ON DELETE CASCADE;

--
-- Name: integrations integrations_site_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.integrations
    ADD CONSTRAINT integrations_site_id_fkey FOREIGN KEY (site_id) REFERENCES browser_tabs.sites(id) ON DELETE CASCADE;

--
-- Name: runs runs_integration_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.runs
    ADD CONSTRAINT runs_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES browser_tabs.integrations(id) ON DELETE CASCADE;

--
-- Name: shots shots_click_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.shots
    ADD CONSTRAINT shots_click_id_fkey FOREIGN KEY (click_id) REFERENCES browser_tabs.clicks(id) ON DELETE CASCADE;

--
-- Name: suggestions suggestions_integration_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.suggestions
    ADD CONSTRAINT suggestions_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES browser_tabs.integrations(id) ON DELETE SET NULL;

--
-- Name: suggestions suggestions_site_id_fkey; Type: FK CONSTRAINT; Schema: browser_tabs; Owner: -
--

ALTER TABLE ONLY browser_tabs.suggestions
    ADD CONSTRAINT suggestions_site_id_fkey FOREIGN KEY (site_id) REFERENCES browser_tabs.sites(id) ON DELETE CASCADE;

--
-- PostgreSQL database dump complete
--

-- migrate:down
-- 되돌리지 않는다 (새 기준)
