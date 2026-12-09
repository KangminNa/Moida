-- migrate:up
-- 세션 모으기 · wiki · 그래프 · 정리 · 실행 기록을 지운다 (2026-12-09). vault에는 스크랩(링크 · 메모)만 남고 그 표는 work 스키마다.
-- 스크랩의 세션 소재, 기기 · 에이전트의 tidy 권한, 세션 정리 · 세션 노트 일도 함께 없앤다.

DELETE FROM work.basket_items WHERE kind = 'session';
ALTER TABLE work.basket_items DROP CONSTRAINT basket_items_check;
ALTER TABLE work.basket_items DROP CONSTRAINT basket_items_kind_check;
ALTER TABLE work.basket_items DROP COLUMN ref_id;
ALTER TABLE work.basket_items ADD CONSTRAINT basket_items_kind_check CHECK (kind IN ('photo', 'file', 'link', 'note'));
ALTER TABLE work.basket_items ADD CONSTRAINT basket_items_check CHECK (
  ((kind IN ('photo', 'file')) AND (blob_hash IS NOT NULL))
  OR ((kind = 'link') AND (url IS NOT NULL))
  OR ((kind = 'note') AND (note IS NOT NULL))
);

UPDATE account.devices SET scopes = array_remove(scopes, 'tidy') WHERE 'tidy' = ANY(scopes);
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'run', 'sandbox', 'delegate', 'news', 'inbox']);

UPDATE task.agents SET scopes = array_remove(scopes, 'tidy') WHERE 'tidy' = ANY(scopes);
ALTER TABLE task.agents DROP CONSTRAINT agents_scopes_check;
ALTER TABLE task.agents ADD CONSTRAINT agents_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'write', 'browse', 'code', 'make']);

DROP SCHEMA vault CASCADE;

-- migrate:down
-- 지운 것을 지운 때의 모양 그대로 되살린다 (빈 표와 종류 줄, pg_dump로 뽑은 정의). CI가 모든 마이그레이션을 되돌려 보기 때문.
-- 지운 스크랩의 세션 소재 · tidy 권한은 돌아오지 않는다.

ALTER TABLE task.agents DROP CONSTRAINT agents_scopes_check;
ALTER TABLE task.agents ADD CONSTRAINT agents_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'tidy', 'write', 'browse', 'code', 'make']);
ALTER TABLE account.devices DROP CONSTRAINT devices_scopes_check;
ALTER TABLE account.devices ADD CONSTRAINT devices_scopes_check
  CHECK (scopes <@ ARRAY['upload', 'read_public', 'read_all', 'tidy', 'write', 'run', 'sandbox', 'delegate', 'news', 'inbox']);

ALTER TABLE work.basket_items DROP CONSTRAINT basket_items_check;
ALTER TABLE work.basket_items DROP CONSTRAINT basket_items_kind_check;
ALTER TABLE work.basket_items ADD COLUMN ref_id uuid;
ALTER TABLE work.basket_items ADD CONSTRAINT basket_items_kind_check CHECK (kind IN ('session', 'photo', 'file', 'link', 'note'));
ALTER TABLE work.basket_items ADD CONSTRAINT basket_items_check CHECK (
  ((kind = 'session') AND (ref_id IS NOT NULL))
  OR ((kind IN ('photo', 'file')) AND (blob_hash IS NOT NULL))
  OR ((kind = 'link') AND (url IS NOT NULL))
  OR ((kind = 'note') AND (note IS NOT NULL))
);

--
-- Name: vault; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA vault;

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
    work_tidy boolean DEFAULT true NOT NULL,
    CONSTRAINT tidy_settings_cadence_check CHECK ((cadence = ANY (ARRAY['save'::text, 'daily'::text])))
);

--
-- Name: wiki_reads; Type: TABLE; Schema: vault; Owner: -
--

CREATE TABLE vault.wiki_reads (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    wiki_id uuid NOT NULL,
    task_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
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
-- Name: wiki_reads wiki_reads_pkey; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_reads
    ADD CONSTRAINT wiki_reads_pkey PRIMARY KEY (id);

--
-- Name: wiki_reads wiki_reads_wiki_id_task_id_key; Type: CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_reads
    ADD CONSTRAINT wiki_reads_wiki_id_task_id_key UNIQUE (wiki_id, task_id);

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
-- Name: wiki_reads_space; Type: INDEX; Schema: vault; Owner: -
--

CREATE INDEX wiki_reads_space ON vault.wiki_reads USING btree (space_id, wiki_id);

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
-- Name: wiki_reads wiki_reads_append_only; Type: TRIGGER; Schema: vault; Owner: -
--

CREATE TRIGGER wiki_reads_append_only BEFORE DELETE OR UPDATE ON vault.wiki_reads FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: wiki_revisions wiki_revisions_append_only; Type: TRIGGER; Schema: vault; Owner: -
--

CREATE TRIGGER wiki_revisions_append_only BEFORE DELETE OR UPDATE ON vault.wiki_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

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
-- Name: wiki_reads wiki_reads_wiki_id_fkey; Type: FK CONSTRAINT; Schema: vault; Owner: -
--

ALTER TABLE ONLY vault.wiki_reads
    ADD CONSTRAINT wiki_reads_wiki_id_fkey FOREIGN KEY (wiki_id) REFERENCES vault.wikis(node_id);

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

INSERT INTO vault.node_kinds VALUES ('session', 'AI 작업 세션');
INSERT INTO vault.node_kinds VALUES ('category', '지도의 구역. 사람이 만들고 AI는 제안만 한다');
INSERT INTO vault.node_kinds VALUES ('wiki', '여러 세션을 모아 쓴 정리 문서');
INSERT INTO vault.edge_kinds VALUES ('material', true, true, '세션 → 대표가 아닌 다른 wiki의 재료');
INSERT INTO vault.edge_kinds VALUES ('link', false, true, 'wiki ↔ wiki 링크');
INSERT INTO vault.edge_kinds VALUES ('similar', false, true, '세션 ↔ 세션, 의미 검색으로 계산한 비슷함');
INSERT INTO vault.edge_kinds VALUES ('replaces', true, true, 'wiki → 대체한 옛 wiki. 옛 wiki는 히스토리');
