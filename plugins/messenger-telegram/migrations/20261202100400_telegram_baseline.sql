-- migrate:up
-- Moida 2 새 기준 마이그레이션 (2026-12-02, D2): 기능 패키지 messenger-telegram의 그전 마이그레이션을 이 하나로 합쳤다 (git 기록에 그전 파일).
-- 이미 깔린 Moida는 새로 설치 → 복원으로 옮긴다

--
-- PostgreSQL database dump
--

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET LOCAL check_function_bodies = false;

--
-- Name: telegram; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA telegram;

--
-- Name: links; Type: TABLE; Schema: telegram; Owner: -
--

CREATE TABLE telegram.links (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    user_id bigint NOT NULL,
    chat_id bigint NOT NULL,
    name text NOT NULL,
    current_chat uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT links_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100)))
);

--
-- Name: pairings; Type: TABLE; Schema: telegram; Owner: -
--

CREATE TABLE telegram.pairings (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    code_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pairings_code_hash_check CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text))
);

--
-- Name: threads; Type: TABLE; Schema: telegram; Owner: -
--

CREATE TABLE telegram.threads (
    chat_id uuid NOT NULL,
    link_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: links links_pkey; Type: CONSTRAINT; Schema: telegram; Owner: -
--

ALTER TABLE ONLY telegram.links
    ADD CONSTRAINT links_pkey PRIMARY KEY (id);

--
-- Name: links links_user_id_key; Type: CONSTRAINT; Schema: telegram; Owner: -
--

ALTER TABLE ONLY telegram.links
    ADD CONSTRAINT links_user_id_key UNIQUE (user_id);

--
-- Name: pairings pairings_code_hash_key; Type: CONSTRAINT; Schema: telegram; Owner: -
--

ALTER TABLE ONLY telegram.pairings
    ADD CONSTRAINT pairings_code_hash_key UNIQUE (code_hash);

--
-- Name: pairings pairings_pkey; Type: CONSTRAINT; Schema: telegram; Owner: -
--

ALTER TABLE ONLY telegram.pairings
    ADD CONSTRAINT pairings_pkey PRIMARY KEY (id);

--
-- Name: threads threads_pkey; Type: CONSTRAINT; Schema: telegram; Owner: -
--

ALTER TABLE ONLY telegram.threads
    ADD CONSTRAINT threads_pkey PRIMARY KEY (chat_id);

--
-- Name: links_space_idx; Type: INDEX; Schema: telegram; Owner: -
--

CREATE INDEX links_space_idx ON telegram.links USING btree (space_id, id DESC);

--
-- Name: pairings_space_idx; Type: INDEX; Schema: telegram; Owner: -
--

CREATE INDEX pairings_space_idx ON telegram.pairings USING btree (space_id);

--
-- Name: threads_link_idx; Type: INDEX; Schema: telegram; Owner: -
--

CREATE INDEX threads_link_idx ON telegram.threads USING btree (link_id);

--
-- Name: threads threads_link_id_fkey; Type: FK CONSTRAINT; Schema: telegram; Owner: -
--

ALTER TABLE ONLY telegram.threads
    ADD CONSTRAINT threads_link_id_fkey FOREIGN KEY (link_id) REFERENCES telegram.links(id) ON DELETE CASCADE;

--
-- PostgreSQL database dump complete
--

-- migrate:down
-- 되돌리지 않는다 (새 기준)
