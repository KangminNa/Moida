-- migrate:up
-- Moida 2 새 기준 마이그레이션 (2026-12-02, D2): 기능 패키지 email의 그전 마이그레이션을 이 하나로 합쳤다 (git 기록에 그전 파일).
-- 이미 깔린 Moida는 새로 설치 → 복원으로 옮긴다

--
-- PostgreSQL database dump
--

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET LOCAL check_function_bodies = false;

--
-- Name: email; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA email;

--
-- Name: app_mail; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.app_mail (
    app_id uuid NOT NULL,
    space_id uuid NOT NULL,
    daily_max integer DEFAULT 1 NOT NULL,
    quiet_from smallint,
    quiet_to smallint,
    time_zone text DEFAULT 'Asia/Seoul'::text NOT NULL,
    sender_name text,
    post_notices boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT app_mail_check CHECK (((quiet_from IS NULL) = (quiet_to IS NULL))),
    CONSTRAINT app_mail_daily_max_check CHECK (((daily_max >= 1) AND (daily_max <= 3))),
    CONSTRAINT app_mail_quiet_from_check CHECK (((quiet_from >= 0) AND (quiet_from <= 23))),
    CONSTRAINT app_mail_quiet_to_check CHECK (((quiet_to >= 0) AND (quiet_to <= 23))),
    CONSTRAINT app_mail_sender_name_check CHECK (((char_length(sender_name) >= 1) AND (char_length(sender_name) <= 50))),
    CONSTRAINT app_mail_time_zone_check CHECK (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 60)))
);

--
-- Name: deliveries; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.deliveries (
    send_id uuid NOT NULL,
    subscriber_id uuid NOT NULL,
    status text NOT NULL,
    error text,
    claimed_at timestamp with time zone,
    sent_at timestamp with time zone,
    CONSTRAINT deliveries_error_check CHECK ((char_length(error) <= 300)),
    CONSTRAINT deliveries_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);

--
-- Name: lists; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.lists (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    name text NOT NULL,
    daily_max integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lists_daily_max_check CHECK (((daily_max >= 1) AND (daily_max <= 3))),
    CONSTRAINT lists_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 40)))
);

--
-- Name: notify_apps; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.notify_apps (
    app_id uuid NOT NULL,
    space_id uuid NOT NULL,
    enabled_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: notify_members; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.notify_members (
    member_id uuid NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    token text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notify_members_token_check CHECK ((token ~ '^[A-Za-z0-9_-]{43}$'::text))
);

--
-- Name: notify_notes; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.notify_notes (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    member_id uuid NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    sent_at timestamp with time zone,
    CONSTRAINT notify_notes_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT notify_notes_error_check CHECK ((char_length(error) <= 300)),
    CONSTRAINT notify_notes_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'sent'::text, 'failed'::text]))),
    CONSTRAINT notify_notes_subject_check CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 80)))
);

--
-- Name: sends; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.sends (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid,
    app_name text,
    post_id uuid,
    title text NOT NULL,
    link text,
    status text NOT NULL,
    total integer DEFAULT 0 NOT NULL,
    sent integer DEFAULT 0 NOT NULL,
    failed integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    kind text DEFAULT 'post'::text NOT NULL,
    body text,
    request_id text,
    approval_id uuid,
    posts uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    send_after timestamp with time zone,
    source text,
    list_id uuid,
    CONSTRAINT sends_body_check CHECK ((char_length(body) <= 20000)),
    CONSTRAINT sends_kind_check CHECK ((kind = ANY (ARRAY['post'::text, 'news'::text, 'app'::text, 'list'::text, 'direct'::text]))),
    CONSTRAINT sends_kind_fields CHECK ((((kind = 'post'::text) AND (post_id IS NOT NULL) AND (app_id IS NOT NULL) AND (app_name IS NOT NULL) AND (link IS NOT NULL)) OR ((kind = 'news'::text) AND (post_id IS NULL) AND (body IS NOT NULL) AND (request_id IS NOT NULL)) OR ((kind = 'app'::text) AND (post_id IS NULL) AND (app_id IS NOT NULL) AND (app_name IS NOT NULL) AND (body IS NOT NULL) AND (request_id IS NOT NULL) AND (source IS NOT NULL)) OR ((kind = 'list'::text) AND (post_id IS NULL) AND (app_id IS NULL) AND (app_name IS NOT NULL) AND (body IS NOT NULL) AND (request_id IS NOT NULL) AND (source IS NOT NULL)) OR ((kind = 'direct'::text) AND (post_id IS NULL) AND (app_id IS NOT NULL) AND (app_name IS NOT NULL) AND (body IS NOT NULL) AND (request_id IS NOT NULL) AND (source IS NULL)))),
    CONSTRAINT sends_request_id_check CHECK ((char_length(request_id) <= 200)),
    CONSTRAINT sends_source_check CHECK ((source = ANY (ARRAY['function'::text, 'agent'::text]))),
    CONSTRAINT sends_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'ready'::text, 'waiting'::text, 'sending'::text, 'done'::text, 'cancelled'::text])))
);

--
-- Name: subscribers; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.subscribers (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    app_id uuid,
    app_name text,
    address text NOT NULL,
    status text NOT NULL,
    token text NOT NULL,
    confirm_sent_at timestamp with time zone,
    confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    space_id uuid,
    account_id uuid,
    member_id uuid,
    list_id uuid,
    person_name text,
    gets_posts boolean DEFAULT true NOT NULL,
    gets_news boolean DEFAULT true NOT NULL,
    asked text[] DEFAULT '{}'::text[] NOT NULL,
    ask_sent_at timestamp with time zone,
    move_to text,
    move_token text,
    move_sent_at timestamp with time zone,
    CONSTRAINT subscribers_address_check CHECK ((((char_length(address) >= 3) AND (char_length(address) <= 254)) AND (address = lower(address)))),
    CONSTRAINT subscribers_app_name_check CHECK (((char_length(app_name) >= 1) AND (char_length(app_name) <= 100))),
    CONSTRAINT subscribers_asked_check CHECK ((asked <@ ARRAY['posts'::text, 'news'::text])),
    CONSTRAINT subscribers_kind_fields CHECK ((((list_id IS NULL) AND (account_id IS NULL) AND (member_id IS NULL) AND (app_id IS NOT NULL) AND (app_name IS NOT NULL)) OR ((list_id IS NULL) AND (account_id IS NOT NULL) AND (member_id IS NULL) AND (app_id IS NULL) AND (space_id IS NOT NULL) AND (status = 'active'::text)) OR ((list_id IS NULL) AND (member_id IS NOT NULL) AND (account_id IS NULL) AND (app_id IS NOT NULL) AND (app_name IS NOT NULL) AND (space_id IS NOT NULL) AND (status = 'active'::text)) OR ((list_id IS NOT NULL) AND (account_id IS NULL) AND (member_id IS NULL) AND (app_id IS NULL) AND (app_name IS NOT NULL) AND (space_id IS NOT NULL) AND (person_name IS NOT NULL)))),
    CONSTRAINT subscribers_move_pair CHECK (((move_to IS NULL) = (move_token IS NULL))),
    CONSTRAINT subscribers_person_name_check CHECK (((char_length(person_name) >= 1) AND (char_length(person_name) <= 40))),
    CONSTRAINT subscribers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text]))),
    CONSTRAINT subscribers_token_check CHECK ((token ~ '^[A-Za-z0-9_-]{43}$'::text))
);

--
-- Name: usage; Type: TABLE; Schema: email; Owner: -
--

CREATE TABLE email.usage (
    day date NOT NULL,
    kind text NOT NULL,
    sent integer DEFAULT 0 NOT NULL,
    blocked integer DEFAULT 0 NOT NULL,
    CONSTRAINT usage_blocked_check CHECK ((blocked >= 0)),
    CONSTRAINT usage_kind_check CHECK ((kind = ANY (ARRAY['code'::text, 'notice'::text, 'answer'::text, 'test'::text, 'confirm'::text, 'post'::text, 'news'::text, 'notify'::text, 'app'::text, 'list'::text, 'direct'::text]))),
    CONSTRAINT usage_sent_check CHECK ((sent >= 0))
);

--
-- Name: app_mail app_mail_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.app_mail
    ADD CONSTRAINT app_mail_pkey PRIMARY KEY (app_id);

--
-- Name: deliveries deliveries_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.deliveries
    ADD CONSTRAINT deliveries_pkey PRIMARY KEY (send_id, subscriber_id);

--
-- Name: lists lists_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.lists
    ADD CONSTRAINT lists_pkey PRIMARY KEY (id);

--
-- Name: lists lists_space_id_name_key; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.lists
    ADD CONSTRAINT lists_space_id_name_key UNIQUE (space_id, name);

--
-- Name: notify_apps notify_apps_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.notify_apps
    ADD CONSTRAINT notify_apps_pkey PRIMARY KEY (app_id);

--
-- Name: notify_members notify_members_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.notify_members
    ADD CONSTRAINT notify_members_pkey PRIMARY KEY (member_id);

--
-- Name: notify_members notify_members_token_key; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.notify_members
    ADD CONSTRAINT notify_members_token_key UNIQUE (token);

--
-- Name: notify_notes notify_notes_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.notify_notes
    ADD CONSTRAINT notify_notes_pkey PRIMARY KEY (id);

--
-- Name: sends sends_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.sends
    ADD CONSTRAINT sends_pkey PRIMARY KEY (id);

--
-- Name: sends sends_post_id_key; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.sends
    ADD CONSTRAINT sends_post_id_key UNIQUE (post_id);

--
-- Name: subscribers subscribers_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.subscribers
    ADD CONSTRAINT subscribers_pkey PRIMARY KEY (id);

--
-- Name: usage usage_pkey; Type: CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.usage
    ADD CONSTRAINT usage_pkey PRIMARY KEY (day, kind);

--
-- Name: deliveries_status_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX deliveries_status_idx ON email.deliveries USING btree (status, claimed_at);

--
-- Name: notify_members_app_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX notify_members_app_idx ON email.notify_members USING btree (app_id);

--
-- Name: notify_notes_member_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX notify_notes_member_idx ON email.notify_notes USING btree (member_id, created_at);

--
-- Name: notify_notes_status_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX notify_notes_status_idx ON email.notify_notes USING btree (status, created_at);

--
-- Name: sends_app_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX sends_app_idx ON email.sends USING btree (app_id, created_at) WHERE (kind = 'app'::text);

--
-- Name: sends_direct_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX sends_direct_idx ON email.sends USING btree (app_id, created_at) WHERE (kind = 'direct'::text);

--
-- Name: sends_list_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX sends_list_idx ON email.sends USING btree (list_id, created_at) WHERE (kind = 'list'::text);

--
-- Name: sends_request_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE UNIQUE INDEX sends_request_idx ON email.sends USING btree (space_id, request_id) WHERE (request_id IS NOT NULL);

--
-- Name: sends_space_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX sends_space_idx ON email.sends USING btree (space_id, created_at DESC);

--
-- Name: subscribers_account_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE UNIQUE INDEX subscribers_account_idx ON email.subscribers USING btree (account_id) WHERE (account_id IS NOT NULL);

--
-- Name: subscribers_app_address_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE UNIQUE INDEX subscribers_app_address_idx ON email.subscribers USING btree (app_id, address) WHERE (member_id IS NULL);

--
-- Name: subscribers_app_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX subscribers_app_idx ON email.subscribers USING btree (app_id, status);

--
-- Name: subscribers_asked_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX subscribers_asked_idx ON email.subscribers USING btree (created_at) WHERE ((asked <> '{}'::text[]) AND (ask_sent_at IS NULL));

--
-- Name: subscribers_list_address_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE UNIQUE INDEX subscribers_list_address_idx ON email.subscribers USING btree (list_id, address) WHERE (list_id IS NOT NULL);

--
-- Name: subscribers_member_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE UNIQUE INDEX subscribers_member_idx ON email.subscribers USING btree (member_id) WHERE (member_id IS NOT NULL);

--
-- Name: subscribers_move_token_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX subscribers_move_token_idx ON email.subscribers USING btree (move_token) WHERE (move_token IS NOT NULL);

--
-- Name: subscribers_space_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX subscribers_space_idx ON email.subscribers USING btree (space_id) WHERE (account_id IS NOT NULL);

--
-- Name: subscribers_token_idx; Type: INDEX; Schema: email; Owner: -
--

CREATE INDEX subscribers_token_idx ON email.subscribers USING btree (token);

--
-- Name: deliveries deliveries_send_id_fkey; Type: FK CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.deliveries
    ADD CONSTRAINT deliveries_send_id_fkey FOREIGN KEY (send_id) REFERENCES email.sends(id) ON DELETE CASCADE;

--
-- Name: sends sends_list_id_fkey; Type: FK CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.sends
    ADD CONSTRAINT sends_list_id_fkey FOREIGN KEY (list_id) REFERENCES email.lists(id) ON DELETE SET NULL;

--
-- Name: subscribers subscribers_list_id_fkey; Type: FK CONSTRAINT; Schema: email; Owner: -
--

ALTER TABLE ONLY email.subscribers
    ADD CONSTRAINT subscribers_list_id_fkey FOREIGN KEY (list_id) REFERENCES email.lists(id) ON DELETE CASCADE;

--
-- PostgreSQL database dump complete
--

-- migrate:down
-- 되돌리지 않는다 (새 기준)
