-- migrate:up
-- Moida 2 새 기준 마이그레이션 (2026-12-02, D2): 기능 패키지 code-github의 그전 마이그레이션을 이 하나로 합쳤다 (git 기록에 그전 파일).
-- 이미 깔린 Moida는 새로 설치 → 복원으로 옮긴다

--
-- PostgreSQL database dump
--

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET LOCAL check_function_bodies = false;

--
-- Name: code_github; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA code_github;

--
-- Name: pulls; Type: TABLE; Schema: code_github; Owner: -
--

CREATE TABLE code_github.pulls (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    repo_id uuid NOT NULL,
    task_id uuid NOT NULL,
    branch text NOT NULL,
    number integer NOT NULL,
    url text NOT NULL,
    head_sha text NOT NULL,
    checks jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merge_approval_id uuid,
    merge_asked_at timestamp with time zone,
    merge_error text,
    CONSTRAINT pulls_branch_check CHECK ((branch ~ '^(moida|cairn)/[0-9a-f-]{36}$'::text)),
    CONSTRAINT pulls_checks_check CHECK ((jsonb_typeof(checks) = 'array'::text)),
    CONSTRAINT pulls_head_sha_check CHECK ((head_sha ~ '^[0-9a-f]{40}$'::text)),
    CONSTRAINT pulls_merge_error_check CHECK ((char_length(merge_error) <= 500)),
    CONSTRAINT pulls_merging CHECK (((status <> 'merging'::text) OR ((merge_approval_id IS NOT NULL) AND (merge_asked_at IS NOT NULL)))),
    CONSTRAINT pulls_number_check CHECK ((number > 0)),
    CONSTRAINT pulls_status_check CHECK ((status = ANY (ARRAY['open'::text, 'merging'::text, 'merged'::text, 'closed'::text]))),
    CONSTRAINT pulls_url_check CHECK (((url ~ '^https?://'::text) AND (char_length(url) <= 500)))
);

--
-- Name: repos; Type: TABLE; Schema: code_github; Owner: -
--

CREATE TABLE code_github.repos (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    url text NOT NULL,
    base text NOT NULL,
    setup text DEFAULT ''::text NOT NULL,
    checks text[] DEFAULT '{}'::text[] NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT repos_base_check CHECK ((base ~ '^[A-Za-z0-9._/-]{1,100}$'::text)),
    CONSTRAINT repos_checks_check CHECK ((cardinality(checks) <= 10)),
    CONSTRAINT repos_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT repos_setup_check CHECK ((char_length(setup) <= 2000)),
    CONSTRAINT repos_url_check CHECK (((url ~ '^https?://[^/@\s]+/[^/\s]+/[^/\s]+$'::text) AND (char_length(url) <= 300)))
);

--
-- Name: task_asks; Type: TABLE; Schema: code_github; Owner: -
--

CREATE TABLE code_github.task_asks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    repo_id uuid NOT NULL,
    request_id text NOT NULL,
    paths text[] NOT NULL,
    instruction text NOT NULL,
    agent_id uuid,
    asked_by uuid NOT NULL,
    status text DEFAULT 'asked'::text NOT NULL,
    approval_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT task_asks_instruction_check CHECK (((char_length(instruction) >= 1) AND (char_length(instruction) <= 20000))),
    CONSTRAINT task_asks_paths_check CHECK (((cardinality(paths) >= 1) AND (cardinality(paths) <= 20))),
    CONSTRAINT task_asks_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 100))),
    CONSTRAINT task_asks_started CHECK (((status = 'started'::text) = (approval_id IS NOT NULL))),
    CONSTRAINT task_asks_status_check CHECK ((status = ANY (ARRAY['asked'::text, 'started'::text, 'dropped'::text])))
);

--
-- Name: pulls pulls_number_once; Type: CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.pulls
    ADD CONSTRAINT pulls_number_once UNIQUE (repo_id, number);

--
-- Name: pulls pulls_pkey; Type: CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.pulls
    ADD CONSTRAINT pulls_pkey PRIMARY KEY (id);

--
-- Name: pulls pulls_task_once; Type: CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.pulls
    ADD CONSTRAINT pulls_task_once UNIQUE (task_id);

--
-- Name: repos repos_pkey; Type: CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.repos
    ADD CONSTRAINT repos_pkey PRIMARY KEY (id);

--
-- Name: task_asks task_asks_pkey; Type: CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.task_asks
    ADD CONSTRAINT task_asks_pkey PRIMARY KEY (id);

--
-- Name: task_asks task_asks_request_once; Type: CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.task_asks
    ADD CONSTRAINT task_asks_request_once UNIQUE (space_id, asked_by, request_id);

--
-- Name: pulls_space_idx; Type: INDEX; Schema: code_github; Owner: -
--

CREATE INDEX pulls_space_idx ON code_github.pulls USING btree (space_id, id DESC);

--
-- Name: repos_space_idx; Type: INDEX; Schema: code_github; Owner: -
--

CREATE INDEX repos_space_idx ON code_github.repos USING btree (space_id, id DESC);

--
-- Name: repos_url_once; Type: INDEX; Schema: code_github; Owner: -
--

CREATE UNIQUE INDEX repos_url_once ON code_github.repos USING btree (space_id, url) WHERE (archived_at IS NULL);

--
-- Name: task_asks_space_idx; Type: INDEX; Schema: code_github; Owner: -
--

CREATE INDEX task_asks_space_idx ON code_github.task_asks USING btree (space_id, id DESC);

--
-- Name: pulls pulls_repo_id_fkey; Type: FK CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.pulls
    ADD CONSTRAINT pulls_repo_id_fkey FOREIGN KEY (repo_id) REFERENCES code_github.repos(id);

--
-- Name: task_asks task_asks_repo_id_fkey; Type: FK CONSTRAINT; Schema: code_github; Owner: -
--

ALTER TABLE ONLY code_github.task_asks
    ADD CONSTRAINT task_asks_repo_id_fkey FOREIGN KEY (repo_id) REFERENCES code_github.repos(id);

--
-- PostgreSQL database dump complete
--

-- migrate:down
-- 되돌리지 않는다 (새 기준)
