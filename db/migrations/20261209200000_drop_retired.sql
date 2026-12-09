-- migrate:up

-- 그만둔 기능의 표 · 칸을 지운다 (2026-12-09: 새로 세팅하므로 기록으로 남기지 않는다, 원칙 2의 예외).
-- 앱 · 커뮤니티(2026-12-05 S9) · 검색 뉴스레터(2026-12-06)의 스키마, 작업장 회원(2026-12-09)의 표 · 칸,
-- 코드 없이 남은 발행 계획 표, 값 목록의 'member'

DROP SCHEMA app CASCADE;
DROP SCHEMA community CASCADE;
DROP SCHEMA search CASCADE;

DROP TABLE account.member_sessions;
DROP TABLE account.members;
DROP TABLE account.terms;

DROP TABLE workshop.invites;
DROP TABLE workshop.grants;
DROP TABLE workshop.join_links;
DROP TABLE workshop.room_requests;
DROP TABLE workshop.room_keys;
DROP TABLE workshop.penpot_members;
DROP TABLE workshop.publishes;
DROP FUNCTION workshop.room_requests_fixed();
DROP FUNCTION workshop.publishes_fixed();

ALTER TABLE task.chats DROP CONSTRAINT chats_member, DROP CONSTRAINT chats_room_only;
ALTER TABLE task.chats DROP COLUMN member_id, DROP COLUMN room_only;
ALTER TABLE workshop.rooms DROP CONSTRAINT rooms_talk_budget, DROP COLUMN talk_budget_micros;

-- 쓴 사람의 종류에서 회원을 뺀다. 새로 세팅한 DB에는 회원 줄이 없다 (있으면 여기서 멈춘다)
ALTER TABLE workshop.items DROP CONSTRAINT items_by_kind_check,
  ADD CONSTRAINT items_by_kind_check CHECK (by_kind IN ('owner', 'agent'));
ALTER TABLE workshop.item_versions DROP CONSTRAINT item_versions_by_kind_check,
  ADD CONSTRAINT item_versions_by_kind_check CHECK (by_kind IN ('owner', 'agent'));
ALTER TABLE workshop.comments DROP CONSTRAINT comments_by_kind_check,
  ADD CONSTRAINT comments_by_kind_check CHECK (by_kind IN ('owner', 'agent'));
ALTER TABLE workshop.item_drafts DROP CONSTRAINT item_drafts_updated_by_kind_check,
  ADD CONSTRAINT item_drafts_updated_by_kind_check CHECK (updated_by_kind IN ('owner'));
ALTER TABLE workshop.suggestions DROP CONSTRAINT suggestions_by_kind_check,
  ADD CONSTRAINT suggestions_by_kind_check CHECK (by_kind IN ('agent'));
ALTER TABLE workshop.suggestions DROP CONSTRAINT suggestions_closed_by_kind_check,
  ADD CONSTRAINT suggestions_closed_by_kind_check CHECK (closed_by_kind IN ('owner'));
ALTER TABLE workshop.design_runs DROP CONSTRAINT design_runs_actor_kind_check,
  ADD CONSTRAINT design_runs_actor_kind_check CHECK (actor_kind IN ('agent'));
ALTER TABLE workshop.design_files DROP CONSTRAINT design_files_applied_by_kind_check,
  ADD CONSTRAINT design_files_applied_by_kind_check CHECK (applied_by_kind IN ('owner'));
ALTER TABLE account.oidc_codes DROP CONSTRAINT oidc_codes_subject_kind_check,
  ADD CONSTRAINT oidc_codes_subject_kind_check CHECK (subject_kind IN ('owner', 'agent'));

-- migrate:down

-- 지운 것을 지운 때의 모양 그대로 되살린다 (빈 표, pg_dump로 뽑은 정의). CI가 모든 마이그레이션을 되돌려 보기 때문

ALTER TABLE account.oidc_codes DROP CONSTRAINT oidc_codes_subject_kind_check,
  ADD CONSTRAINT oidc_codes_subject_kind_check CHECK (subject_kind IN ('owner', 'member', 'agent'));
ALTER TABLE workshop.design_files DROP CONSTRAINT design_files_applied_by_kind_check,
  ADD CONSTRAINT design_files_applied_by_kind_check CHECK (applied_by_kind IN ('owner', 'member'));
ALTER TABLE workshop.design_runs DROP CONSTRAINT design_runs_actor_kind_check,
  ADD CONSTRAINT design_runs_actor_kind_check CHECK (actor_kind IN ('agent', 'member'));
ALTER TABLE workshop.suggestions DROP CONSTRAINT suggestions_closed_by_kind_check,
  ADD CONSTRAINT suggestions_closed_by_kind_check CHECK (closed_by_kind IN ('owner', 'member'));
ALTER TABLE workshop.suggestions DROP CONSTRAINT suggestions_by_kind_check,
  ADD CONSTRAINT suggestions_by_kind_check CHECK (by_kind IN ('agent', 'member'));
ALTER TABLE workshop.item_drafts DROP CONSTRAINT item_drafts_updated_by_kind_check,
  ADD CONSTRAINT item_drafts_updated_by_kind_check CHECK (updated_by_kind IN ('owner', 'member'));
ALTER TABLE workshop.comments DROP CONSTRAINT comments_by_kind_check,
  ADD CONSTRAINT comments_by_kind_check CHECK (by_kind IN ('owner', 'member', 'agent'));
ALTER TABLE workshop.item_versions DROP CONSTRAINT item_versions_by_kind_check,
  ADD CONSTRAINT item_versions_by_kind_check CHECK (by_kind IN ('owner', 'member', 'agent'));
ALTER TABLE workshop.items DROP CONSTRAINT items_by_kind_check,
  ADD CONSTRAINT items_by_kind_check CHECK (by_kind IN ('owner', 'member', 'agent'));

ALTER TABLE workshop.rooms ADD COLUMN talk_budget_micros bigint,
  ADD CONSTRAINT rooms_talk_budget CHECK (talk_budget_micros IS NULL OR talk_budget_micros BETWEEN 1 AND 1000000000);
ALTER TABLE task.chats ADD COLUMN room_only boolean NOT NULL DEFAULT false, ADD COLUMN member_id uuid,
  ADD CONSTRAINT chats_room_only CHECK (NOT room_only OR room_id IS NOT NULL),
  ADD CONSTRAINT chats_member CHECK (member_id IS NULL OR room_only);
CREATE UNIQUE INDEX chats_member_talk ON task.chats (room_id, member_id)
  WHERE member_id IS NOT NULL AND deleted_at IS NULL;

CREATE OR REPLACE FUNCTION workshop.room_requests_fixed()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.member_id IS DISTINCT FROM OLD.member_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id OR NEW.space_id IS DISTINCT FROM OLD.space_id
    OR NEW.item_version_id IS DISTINCT FROM OLD.item_version_id
    OR (OLD.state <> 'pending' AND NEW.state IS DISTINCT FROM OLD.state)
    OR (OLD.chat_id IS NOT NULL AND NEW.chat_id IS DISTINCT FROM OLD.chat_id) THEN
    RAISE EXCEPTION '요청은 바꾸지 않아요 (정한 요청은 그대로 둬요)';
  END IF;
  RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION workshop.publishes_fixed()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.space_id IS DISTINCT FROM OLD.space_id OR NEW.room_id IS DISTINCT FROM OLD.room_id
    OR NEW.item_id IS DISTINCT FROM OLD.item_id OR NEW.item_version_id IS DISTINCT FROM OLD.item_version_id
    OR NEW.target IS DISTINCT FROM OLD.target OR NEW.subject IS DISTINCT FROM OLD.subject
    OR NEW.intro IS DISTINCT FROM OLD.intro OR NEW.by_kind IS DISTINCT FROM OLD.by_kind
    OR NEW.by_id IS DISTINCT FROM OLD.by_id OR NEW.request_id IS DISTINCT FROM OLD.request_id
    OR OLD.state <> 'pending' THEN
    RAISE EXCEPTION '발행 계획은 바꾸지 않아요 (정한 계획은 그대로 둬요)';
  END IF;
  RETURN NEW;
END $function$
;

--
-- PostgreSQL database dump
--

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

--
-- Name: member_sessions; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.member_sessions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    member_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT member_sessions_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);

--
-- Name: members; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.members (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    email text,
    email_key text,
    name text,
    terms_version integer NOT NULL,
    privacy_version integer NOT NULL,
    left_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT members_email_check CHECK ((char_length(email) <= 254)),
    CONSTRAINT members_email_key_check CHECK ((char_length(email_key) <= 254)),
    CONSTRAINT members_left CHECK (((left_at IS NULL) = ((email IS NOT NULL) AND (email_key IS NOT NULL)))),
    CONSTRAINT members_name_check CHECK ((char_length(name) <= 40)),
    CONSTRAINT members_privacy_version_check CHECK ((privacy_version >= 1)),
    CONSTRAINT members_terms_version_check CHECK ((terms_version >= 1))
);

--
-- Name: terms; Type: TABLE; Schema: account; Owner: -
--

CREATE TABLE account.terms (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    version integer NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT terms_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 50000))),
    CONSTRAINT terms_kind_check CHECK ((kind = ANY (ARRAY['terms'::text, 'privacy'::text]))),
    CONSTRAINT terms_version_check CHECK ((version >= 1))
);

--
-- Name: grants; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.grants (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    member_id uuid,
    project_id uuid,
    room_id uuid,
    role text NOT NULL,
    state text NOT NULL,
    via text NOT NULL,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT grants_member CHECK (((member_id IS NOT NULL) OR (state = ANY (ARRAY['invited'::text, 'left'::text])))),
    CONSTRAINT grants_role_check CHECK ((role = ANY (ARRAY['view'::text, 'comment'::text, 'edit'::text, 'request'::text, 'talk'::text]))),
    CONSTRAINT grants_state_check CHECK ((state = ANY (ARRAY['invited'::text, 'requested'::text, 'active'::text, 'declined'::text, 'left'::text]))),
    CONSTRAINT grants_target CHECK (((project_id IS NULL) <> (room_id IS NULL))),
    CONSTRAINT grants_via_check CHECK ((via = ANY (ARRAY['invite'::text, 'link'::text])))
);

--
-- Name: invites; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.invites (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    grant_id uuid NOT NULL,
    email text,
    email_key text,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT invites_email_check CHECK ((char_length(email) <= 254)),
    CONSTRAINT invites_email_key_check CHECK ((char_length(email_key) <= 254)),
    CONSTRAINT invites_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invites_used CHECK (((used_at IS NULL) OR ((email IS NULL) AND (email_key IS NULL))))
);

--
-- Name: join_links; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.join_links (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    project_id uuid,
    room_id uuid,
    role text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    disabled_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT join_links_role_check CHECK ((role = ANY (ARRAY['view'::text, 'comment'::text, 'edit'::text, 'request'::text, 'talk'::text]))),
    CONSTRAINT join_links_target CHECK (((project_id IS NULL) <> (room_id IS NULL))),
    CONSTRAINT join_links_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);

--
-- Name: penpot_members; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.penpot_members (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    member_id uuid NOT NULL,
    role text,
    joined boolean DEFAULT false NOT NULL,
    invite_ciphertext bytea,
    invite_nonce bytea,
    error text,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT penpot_members_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT penpot_members_invite CHECK (((invite_ciphertext IS NULL) = (invite_nonce IS NULL))),
    CONSTRAINT penpot_members_role_check CHECK ((role = ANY (ARRAY['viewer'::text, 'editor'::text])))
);

--
-- Name: publishes; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.publishes (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_version_id uuid NOT NULL,
    target text NOT NULL,
    place text,
    place_label text,
    subject text NOT NULL,
    intro text DEFAULT ''::text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    by_kind text NOT NULL,
    by_id uuid,
    engine text,
    note text,
    sent_ref uuid,
    readers integer,
    request_id text NOT NULL,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT publishes_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'member'::text, 'agent'::text]))),
    CONSTRAINT publishes_decided CHECK (((state = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT publishes_engine_check CHECK ((char_length(engine) <= 40)),
    CONSTRAINT publishes_intro_check CHECK ((char_length(intro) <= 1000)),
    CONSTRAINT publishes_label CHECK (((place IS NULL) = (place_label IS NULL))),
    CONSTRAINT publishes_note_check CHECK (((char_length(note) >= 1) AND (char_length(note) <= 1000))),
    CONSTRAINT publishes_place_check CHECK (((char_length(place) >= 1) AND (char_length(place) <= 700))),
    CONSTRAINT publishes_place_label_check CHECK (((char_length(place_label) >= 1) AND (char_length(place_label) <= 200))),
    CONSTRAINT publishes_readers_check CHECK ((readers >= 0)),
    CONSTRAINT publishes_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 100))),
    CONSTRAINT publishes_sent CHECK (((state = 'approved'::text) = ((sent_ref IS NOT NULL) AND (place IS NOT NULL) AND (readers IS NOT NULL)))),
    CONSTRAINT publishes_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text]))),
    CONSTRAINT publishes_subject_check CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 120))),
    CONSTRAINT publishes_target_check CHECK ((target = 'letter'::text))
);

--
-- Name: room_keys; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.room_keys (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    member_id uuid NOT NULL,
    label text NOT NULL,
    token_hash text NOT NULL,
    request_id text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_by text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT room_keys_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 40))),
    CONSTRAINT room_keys_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT room_keys_revoked CHECK (((revoked_at IS NULL) = (revoked_by IS NULL))),
    CONSTRAINT room_keys_revoked_by_check CHECK ((revoked_by = ANY (ARRAY['member'::text, 'owner'::text]))),
    CONSTRAINT room_keys_token_hash_check CHECK ((char_length(token_hash) = 64))
);

--
-- Name: room_requests; Type: TABLE; Schema: workshop; Owner: -
--

CREATE TABLE workshop.room_requests (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    room_id uuid NOT NULL,
    member_id uuid NOT NULL,
    item_version_id uuid,
    body text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    note text,
    chat_id uuid,
    request_id text NOT NULL,
    decided_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT room_requests_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT room_requests_chat CHECK (((chat_id IS NULL) OR (state = 'approved'::text))),
    CONSTRAINT room_requests_decided CHECK (((state = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT room_requests_note_check CHECK (((char_length(note) >= 1) AND (char_length(note) <= 1000))),
    CONSTRAINT room_requests_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT room_requests_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))
);

--
-- Name: member_sessions member_sessions_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.member_sessions
    ADD CONSTRAINT member_sessions_pkey PRIMARY KEY (id);

--
-- Name: members members_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.members
    ADD CONSTRAINT members_pkey PRIMARY KEY (id);

--
-- Name: terms terms_pkey; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.terms
    ADD CONSTRAINT terms_pkey PRIMARY KEY (id);

--
-- Name: terms terms_space_id_kind_version_key; Type: CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.terms
    ADD CONSTRAINT terms_space_id_kind_version_key UNIQUE (space_id, kind, version);

--
-- Name: grants grants_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.grants
    ADD CONSTRAINT grants_pkey PRIMARY KEY (id);

--
-- Name: invites invites_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.invites
    ADD CONSTRAINT invites_pkey PRIMARY KEY (id);

--
-- Name: join_links join_links_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.join_links
    ADD CONSTRAINT join_links_pkey PRIMARY KEY (id);

--
-- Name: penpot_members penpot_members_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.penpot_members
    ADD CONSTRAINT penpot_members_pkey PRIMARY KEY (id);

--
-- Name: penpot_members penpot_members_room_id_member_id_key; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.penpot_members
    ADD CONSTRAINT penpot_members_room_id_member_id_key UNIQUE (room_id, member_id);

--
-- Name: publishes publishes_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.publishes
    ADD CONSTRAINT publishes_pkey PRIMARY KEY (id);

--
-- Name: room_keys room_keys_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_keys
    ADD CONSTRAINT room_keys_pkey PRIMARY KEY (id);

--
-- Name: room_requests room_requests_pkey; Type: CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_requests
    ADD CONSTRAINT room_requests_pkey PRIMARY KEY (id);

--
-- Name: member_sessions_member; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX member_sessions_member ON account.member_sessions USING btree (member_id) WHERE (ended_at IS NULL);

--
-- Name: member_sessions_token; Type: INDEX; Schema: account; Owner: -
--

CREATE UNIQUE INDEX member_sessions_token ON account.member_sessions USING btree (token_hash);

--
-- Name: members_email; Type: INDEX; Schema: account; Owner: -
--

CREATE UNIQUE INDEX members_email ON account.members USING btree (space_id, email_key) WHERE (left_at IS NULL);

--
-- Name: members_space; Type: INDEX; Schema: account; Owner: -
--

CREATE INDEX members_space ON account.members USING btree (space_id, created_at DESC);

--
-- Name: grants_live; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX grants_live ON workshop.grants USING btree (member_id, COALESCE(project_id, room_id)) WHERE ((member_id IS NOT NULL) AND (state = ANY (ARRAY['requested'::text, 'active'::text])));

--
-- Name: grants_mine; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX grants_mine ON workshop.grants USING btree (member_id) WHERE ((member_id IS NOT NULL) AND (state = 'active'::text));

--
-- Name: grants_project; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX grants_project ON workshop.grants USING btree (space_id, project_id) WHERE (project_id IS NOT NULL);

--
-- Name: grants_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX grants_room ON workshop.grants USING btree (room_id) WHERE (room_id IS NOT NULL);

--
-- Name: invites_grant; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX invites_grant ON workshop.invites USING btree (grant_id);

--
-- Name: invites_token; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX invites_token ON workshop.invites USING btree (token_hash);

--
-- Name: join_links_live; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX join_links_live ON workshop.join_links USING btree (COALESCE(project_id, room_id)) WHERE (disabled_at IS NULL);

--
-- Name: join_links_token; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX join_links_token ON workshop.join_links USING btree (token_hash);

--
-- Name: publishes_once; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX publishes_once ON workshop.publishes USING btree (space_id, request_id);

--
-- Name: publishes_open; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX publishes_open ON workshop.publishes USING btree (item_version_id, target) WHERE (state = 'pending'::text);

--
-- Name: publishes_pending; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX publishes_pending ON workshop.publishes USING btree (space_id, created_at) WHERE (state = 'pending'::text);

--
-- Name: publishes_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX publishes_room ON workshop.publishes USING btree (room_id, created_at DESC);

--
-- Name: publishes_sent_once; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX publishes_sent_once ON workshop.publishes USING btree (item_version_id, target, place) WHERE (state = 'approved'::text);

--
-- Name: room_keys_once; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX room_keys_once ON workshop.room_keys USING btree (member_id, request_id);

--
-- Name: room_keys_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX room_keys_room ON workshop.room_keys USING btree (room_id, member_id) WHERE (revoked_at IS NULL);

--
-- Name: room_keys_token; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX room_keys_token ON workshop.room_keys USING btree (token_hash);

--
-- Name: room_requests_once; Type: INDEX; Schema: workshop; Owner: -
--

CREATE UNIQUE INDEX room_requests_once ON workshop.room_requests USING btree (member_id, request_id);

--
-- Name: room_requests_pending; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX room_requests_pending ON workshop.room_requests USING btree (space_id, created_at) WHERE (state = 'pending'::text);

--
-- Name: room_requests_room; Type: INDEX; Schema: workshop; Owner: -
--

CREATE INDEX room_requests_room ON workshop.room_requests USING btree (room_id, created_at DESC);

--
-- Name: terms terms_append_only; Type: TRIGGER; Schema: account; Owner: -
--

CREATE TRIGGER terms_append_only BEFORE DELETE OR UPDATE ON account.terms FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: publishes publishes_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER publishes_fixed BEFORE UPDATE ON workshop.publishes FOR EACH ROW EXECUTE FUNCTION workshop.publishes_fixed();

--
-- Name: publishes publishes_no_delete; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER publishes_no_delete BEFORE DELETE ON workshop.publishes FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: room_requests room_requests_fixed; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER room_requests_fixed BEFORE UPDATE ON workshop.room_requests FOR EACH ROW EXECUTE FUNCTION workshop.room_requests_fixed();

--
-- Name: room_requests room_requests_no_delete; Type: TRIGGER; Schema: workshop; Owner: -
--

CREATE TRIGGER room_requests_no_delete BEFORE DELETE ON workshop.room_requests FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: member_sessions member_sessions_member_id_fkey; Type: FK CONSTRAINT; Schema: account; Owner: -
--

ALTER TABLE ONLY account.member_sessions
    ADD CONSTRAINT member_sessions_member_id_fkey FOREIGN KEY (member_id) REFERENCES account.members(id);

--
-- Name: grants grants_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.grants
    ADD CONSTRAINT grants_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: invites invites_grant_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.invites
    ADD CONSTRAINT invites_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES workshop.grants(id);

--
-- Name: join_links join_links_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.join_links
    ADD CONSTRAINT join_links_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: penpot_members penpot_members_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.penpot_members
    ADD CONSTRAINT penpot_members_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: publishes publishes_item_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.publishes
    ADD CONSTRAINT publishes_item_id_fkey FOREIGN KEY (item_id) REFERENCES workshop.items(id);

--
-- Name: publishes publishes_item_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.publishes
    ADD CONSTRAINT publishes_item_version_id_fkey FOREIGN KEY (item_version_id) REFERENCES workshop.item_versions(id);

--
-- Name: publishes publishes_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.publishes
    ADD CONSTRAINT publishes_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: room_keys room_keys_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_keys
    ADD CONSTRAINT room_keys_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- Name: room_requests room_requests_item_version_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_requests
    ADD CONSTRAINT room_requests_item_version_id_fkey FOREIGN KEY (item_version_id) REFERENCES workshop.item_versions(id);

--
-- Name: room_requests room_requests_room_id_fkey; Type: FK CONSTRAINT; Schema: workshop; Owner: -
--

ALTER TABLE ONLY workshop.room_requests
    ADD CONSTRAINT room_requests_room_id_fkey FOREIGN KEY (room_id) REFERENCES workshop.rooms(id);

--
-- PostgreSQL database dump complete
--

--
-- PostgreSQL database dump
--

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

--
-- Name: app; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA app;

--
-- Name: community; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA community;

--
-- Name: search; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA search;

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
-- Name: app_row_revision(); Type: FUNCTION; Schema: community; Owner: -
--

CREATE FUNCTION community.app_row_revision() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.revision := 1;
    RETURN NEW;
  END IF;
  NEW.revision := OLD.revision;
  IF (to_jsonb(NEW) - ARRAY['status', 'published_at', 'updated_at', 'revision'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'published_at', 'updated_at', 'revision']) THEN
    NEW.revision := OLD.revision + 1;
  END IF;
  RETURN NEW;
END $$;

--
-- Name: cards_fixed(); Type: FUNCTION; Schema: search; Owner: -
--

CREATE FUNCTION search.cards_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF current_setting('cairn.allow_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '카드는 지우지 않아요 (새 카드로 바꿔요)';
  END IF;
  IF (to_jsonb(NEW) - 'replaced_by' - 'version') IS DISTINCT FROM (to_jsonb(OLD) - 'replaced_by' - 'version') THEN
    RAISE EXCEPTION '카드의 내용은 바꾸지 않아요 (새 카드를 쌓아요)';
  END IF;
  IF OLD.replaced_by IS NOT NULL AND NEW.replaced_by IS DISTINCT FROM OLD.replaced_by THEN
    RAISE EXCEPTION '이미 다른 카드로 바뀐 카드예요';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: app_code_versions; Type: TABLE; Schema: app; Owner: -
--

CREATE TABLE app.app_code_versions (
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
-- Name: apps; Type: TABLE; Schema: app; Owner: -
--

CREATE TABLE app.apps (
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
    CONSTRAINT apps_domain_format CHECK (((domain IS NULL) OR ((char_length(domain) >= 4) AND (char_length(domain) <= 253) AND (domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$'::text)))),
    CONSTRAINT apps_home_public CHECK (((NOT home) OR (visibility = 'public'::text))),
    CONSTRAINT apps_kind_check CHECK ((kind = ANY (ARRAY['blog'::text, 'magazine'::text, 'page'::text, 'community'::text]))),
    CONSTRAINT apps_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 40))),
    CONSTRAINT apps_policy_check CHECK ((char_length(policy) <= 4000)),
    CONSTRAINT apps_slug_check CHECK (((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND ((char_length(slug) >= 2) AND (char_length(slug) <= 30)))),
    CONSTRAINT apps_sort_check CHECK (((sort >= 0) AND (sort <= 1000))),
    CONSTRAINT apps_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'public'::text])))
);

--
-- Name: page_revisions; Type: TABLE; Schema: app; Owner: -
--

CREATE TABLE app.page_revisions (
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
-- Name: pages; Type: TABLE; Schema: app; Owner: -
--

CREATE TABLE app.pages (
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
    CONSTRAINT accounts_email_check CHECK (((char_length(email) >= 3) AND (char_length(email) <= 254) AND (email = lower(email)))),
    CONSTRAINT accounts_login_id_check CHECK ((login_id ~ '^[a-z][a-z0-9_]{3,19}$'::text)),
    CONSTRAINT accounts_news_left CHECK (((left_at IS NULL) OR (news_agreed_at IS NULL))),
    CONSTRAINT accounts_privacy_version_check CHECK ((privacy_version > 0)),
    CONSTRAINT accounts_state_check CHECK ((((left_at IS NULL) AND (password_hash ~~ 'scrypt$%'::text) AND ((login_id IS NOT NULL) OR (email IS NOT NULL))) OR ((left_at IS NOT NULL) AND (login_id IS NULL) AND (email IS NULL) AND (password_hash = ''::text)))),
    CONSTRAINT accounts_terms_version_check CHECK ((terms_version > 0))
);

--
-- Name: app_files; Type: TABLE; Schema: community; Owner: -
--

CREATE TABLE community.app_files (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    app_id uuid NOT NULL,
    blob_hash text NOT NULL,
    mime text NOT NULL,
    size integer NOT NULL,
    by_kind text NOT NULL,
    member_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT app_files_blob_hash_check CHECK ((blob_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT app_files_by_kind_check CHECK ((by_kind = ANY (ARRAY['owner'::text, 'member'::text, 'agent'::text, 'restore'::text]))),
    CONSTRAINT app_files_member CHECK (((by_kind = 'member'::text) = (member_id IS NOT NULL))),
    CONSTRAINT app_files_mime_check CHECK ((mime = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/gif'::text, 'image/webp'::text]))),
    CONSTRAINT app_files_size_check CHECK (((size >= 1) AND (size <= 5242880)))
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
-- Name: articles; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.articles (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    key text NOT NULL,
    population_hash text NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    reading jsonb NOT NULL,
    body jsonb NOT NULL,
    card_ids uuid[] NOT NULL,
    base_article_id uuid,
    write_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT articles_body_check CHECK (((jsonb_typeof(body) = 'object'::text) AND (octet_length((body)::text) <= 32768))),
    CONSTRAINT articles_card_ids_check CHECK ((cardinality(card_ids) <= 100)),
    CONSTRAINT articles_category_check CHECK ((char_length(category) <= 30)),
    CONSTRAINT articles_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600))),
    CONSTRAINT articles_population_hash_check CHECK ((population_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT articles_reading_check CHECK (((jsonb_typeof(reading) = 'object'::text) AND (octet_length((reading)::text) <= 4096)))
);

--
-- Name: cards; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.cards (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    category text NOT NULL,
    title text NOT NULL,
    line text NOT NULL,
    facts jsonb DEFAULT '{}'::jsonb NOT NULL,
    region text,
    starts_on date,
    ends_on date,
    topics text[] DEFAULT '{}'::text[] NOT NULL,
    quote text DEFAULT ''::text NOT NULL,
    url text NOT NULL,
    source_name text NOT NULL,
    license text DEFAULT ''::text NOT NULL,
    fetched_at timestamp with time zone NOT NULL,
    grep_text text NOT NULL,
    digest text NOT NULL,
    expires_at timestamp with time zone,
    replaced_by uuid,
    task_id uuid,
    created_by text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    collect_id uuid,
    feed_id uuid,
    CONSTRAINT cards_category_check CHECK (((char_length(category) >= 1) AND (char_length(category) <= 30))),
    CONSTRAINT cards_created_by_check CHECK ((created_by = ANY (ARRAY['owner'::text, 'ai'::text, 'collector'::text]))),
    CONSTRAINT cards_dates CHECK (((ends_on IS NULL) OR (starts_on IS NULL) OR (ends_on >= starts_on))),
    CONSTRAINT cards_digest_check CHECK ((digest ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT cards_facts_check CHECK (((jsonb_typeof(facts) = 'object'::text) AND (octet_length((facts)::text) <= 4096))),
    CONSTRAINT cards_kind_check CHECK ((kind = ANY (ARRAY['event'::text, 'place'::text, 'policy'::text, 'notice'::text, 'fact'::text, 'news'::text, 'output'::text]))),
    CONSTRAINT cards_license_check CHECK ((char_length(license) <= 60)),
    CONSTRAINT cards_line_check CHECK (((char_length(line) >= 1) AND (char_length(line) <= 200))),
    CONSTRAINT cards_not_self CHECK (((replaced_by IS NULL) OR (replaced_by <> id))),
    CONSTRAINT cards_quote_check CHECK ((char_length(quote) <= 300)),
    CONSTRAINT cards_region_check CHECK ((region ~ '^[0-9]{2,10}$'::text)),
    CONSTRAINT cards_source_name_check CHECK (((char_length(source_name) >= 1) AND (char_length(source_name) <= 100))),
    CONSTRAINT cards_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200))),
    CONSTRAINT cards_topics_check CHECK ((cardinality(topics) <= 12)),
    CONSTRAINT cards_url_check CHECK (((url ~ '^https://'::text) AND (char_length(url) <= 2000)))
);

--
-- Name: clicks; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.clicks (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    query_id uuid NOT NULL,
    card_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: collects; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.collects (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    topic_id uuid,
    key text NOT NULL,
    q text NOT NULL,
    reading jsonb DEFAULT '{}'::jsonb NOT NULL,
    why text NOT NULL,
    slot date NOT NULL,
    status text DEFAULT 'collecting'::text NOT NULL,
    task_id uuid,
    cards integer DEFAULT 0 NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT collects_cards_check CHECK ((cards >= 0)),
    CONSTRAINT collects_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600))),
    CONSTRAINT collects_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT collects_q_check CHECK (((char_length(q) >= 1) AND (char_length(q) <= 200))),
    CONSTRAINT collects_reading_check CHECK ((jsonb_typeof(reading) = 'object'::text)),
    CONSTRAINT collects_status_check CHECK ((status = ANY (ARRAY['collecting'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT collects_why_check CHECK ((why = ANY (ARRAY['request'::text, 'daily'::text])))
);

--
-- Name: deliveries; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.deliveries (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    issue_id uuid NOT NULL,
    subscription_id uuid NOT NULL,
    reader_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    tries integer DEFAULT 0 NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    claimed_at timestamp with time zone,
    sent_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT deliveries_error_check CHECK ((char_length(error) <= 300)),
    CONSTRAINT deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT deliveries_tries_check CHECK (((tries >= 0) AND (tries <= 3)))
);

--
-- Name: feeds; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.feeds (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    topic_id uuid NOT NULL,
    name text NOT NULL,
    url text NOT NULL,
    key_ciphertext bytea,
    key_nonce bytea,
    items_path text DEFAULT ''::text NOT NULL,
    fields jsonb NOT NULL,
    kind text NOT NULL,
    source_name text NOT NULL,
    license text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    last_slot date,
    last_run_at timestamp with time zone,
    last_cards integer DEFAULT 0 NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT feeds_check CHECK (((key_ciphertext IS NULL) = (key_nonce IS NULL))),
    CONSTRAINT feeds_fields_check CHECK ((jsonb_typeof(fields) = 'object'::text)),
    CONSTRAINT feeds_items_path_check CHECK ((char_length(items_path) <= 200)),
    CONSTRAINT feeds_kind_check CHECK ((kind = ANY (ARRAY['event'::text, 'place'::text, 'policy'::text, 'notice'::text, 'fact'::text, 'news'::text]))),
    CONSTRAINT feeds_last_cards_check CHECK ((last_cards >= 0)),
    CONSTRAINT feeds_last_error_check CHECK ((char_length(last_error) <= 300)),
    CONSTRAINT feeds_license_check CHECK ((char_length(license) <= 60)),
    CONSTRAINT feeds_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT feeds_source_name_check CHECK (((char_length(source_name) >= 1) AND (char_length(source_name) <= 200))),
    CONSTRAINT feeds_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text]))),
    CONSTRAINT feeds_url_check CHECK (((url ~ '^https://'::text) AND (char_length(url) <= 2000)))
);

--
-- Name: goldens; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.goldens (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    q text NOT NULL,
    must uuid[] NOT NULL,
    must_not uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    status text NOT NULL,
    created_by text NOT NULL,
    task_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT goldens_created_by_check CHECK ((created_by = ANY (ARRAY['owner'::text, 'ai'::text]))),
    CONSTRAINT goldens_must_check CHECK (((cardinality(must) >= 1) AND (cardinality(must) <= 10))),
    CONSTRAINT goldens_must_not_check CHECK ((cardinality(must_not) <= 10)),
    CONSTRAINT goldens_q_check CHECK (((char_length(q) >= 1) AND (char_length(q) <= 200))),
    CONSTRAINT goldens_status_check CHECK ((status = ANY (ARRAY['candidate'::text, 'active'::text, 'retired'::text])))
);

--
-- Name: issue_images; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.issue_images (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    issue_id uuid NOT NULL,
    page integer NOT NULL,
    blob_hash text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT issue_images_blob_hash_check CHECK ((blob_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT issue_images_height_check CHECK (((height >= 100) AND (height <= 4000))),
    CONSTRAINT issue_images_page_check CHECK (((page >= 1) AND (page <= 20))),
    CONSTRAINT issue_images_width_check CHECK (((width >= 100) AND (width <= 4000)))
);

--
-- Name: issues; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.issues (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    q text NOT NULL,
    key text NOT NULL,
    cadence text NOT NULL,
    format text NOT NULL,
    slot date NOT NULL,
    status text DEFAULT 'ready'::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    card_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    collect_id uuid,
    write_id uuid,
    article_id uuid,
    subject text DEFAULT ''::text NOT NULL,
    markdown text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    origin text DEFAULT 'search'::text NOT NULL,
    origin_ref uuid,
    CONSTRAINT issues_cadence_check CHECK ((cadence = ANY (ARRAY['daily'::text, 'weekly'::text, 'once'::text]))),
    CONSTRAINT issues_card_ids_check CHECK ((cardinality(card_ids) <= 60)),
    CONSTRAINT issues_format_check CHECK ((format = ANY (ARRAY['newsletter'::text, 'list'::text, 'calendar'::text]))),
    CONSTRAINT issues_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600))),
    CONSTRAINT issues_markdown_check CHECK ((char_length(markdown) <= 20000)),
    CONSTRAINT issues_origin_check CHECK ((origin = ANY (ARRAY['search'::text, 'workshop'::text]))),
    CONSTRAINT issues_origin_ref CHECK (((origin = 'workshop'::text) = (origin_ref IS NOT NULL))),
    CONSTRAINT issues_q_check CHECK (((char_length(q) >= 1) AND (char_length(q) <= 200))),
    CONSTRAINT issues_reason_check CHECK ((reason = ANY (ARRAY[''::text, 'no_news'::text, 'write_failed'::text, 'not_found'::text, 'by_owner'::text]))),
    CONSTRAINT issues_status_check CHECK ((status = ANY (ARRAY['collecting'::text, 'writing'::text, 'ready'::text, 'sending'::text, 'sent'::text, 'skipped'::text]))),
    CONSTRAINT issues_subject_check CHECK ((char_length(subject) <= 200))
);

--
-- Name: judgments; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.judgments (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    key text NOT NULL,
    card_id uuid NOT NULL,
    grade smallint NOT NULL,
    judged_by text NOT NULL,
    task_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT judgments_grade_check CHECK (((grade >= 0) AND (grade <= 2))),
    CONSTRAINT judgments_judged_by_check CHECK ((judged_by = ANY (ARRAY['owner'::text, 'ai'::text]))),
    CONSTRAINT judgments_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600)))
);

--
-- Name: loop_runs; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.loop_runs (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    day date NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    batch jsonb DEFAULT '[]'::jsonb NOT NULL,
    result jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    done_at timestamp with time zone,
    CONSTRAINT loop_runs_batch_check CHECK ((jsonb_typeof(batch) = 'array'::text)),
    CONSTRAINT loop_runs_kind_check CHECK ((kind = ANY (ARRAY['judge'::text, 'tune'::text, 'credit'::text]))),
    CONSTRAINT loop_runs_result_check CHECK ((jsonb_typeof(result) = 'object'::text)),
    CONSTRAINT loop_runs_status_check CHECK ((status = ANY (ARRAY['open'::text, 'done'::text, 'failed'::text])))
);

--
-- Name: populations; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.populations (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    hash text NOT NULL,
    card_ids uuid[] NOT NULL,
    weights_seq integer NOT NULL,
    rules_digest text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    trial_id uuid,
    top_size integer,
    CONSTRAINT populations_card_ids_check CHECK ((cardinality(card_ids) <= 100)),
    CONSTRAINT populations_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT populations_rules_digest_check CHECK ((rules_digest ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT populations_top_size_check CHECK ((top_size >= 0)),
    CONSTRAINT populations_weights_seq_check CHECK ((weights_seq >= 0))
);

--
-- Name: queries; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.queries (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    q text NOT NULL,
    key text NOT NULL,
    reading jsonb NOT NULL,
    population_hash text NOT NULL,
    size integer NOT NULL,
    asked_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    trial_id uuid,
    arm text,
    CONSTRAINT queries_arm CHECK (((trial_id IS NULL) = (arm IS NULL))),
    CONSTRAINT queries_arm_check CHECK ((arm = ANY (ARRAY['now'::text, 'pilot'::text]))),
    CONSTRAINT queries_asked_by_check CHECK ((asked_by = ANY (ARRAY['owner'::text, 'ai'::text, 'visitor'::text, 'reader'::text]))),
    CONSTRAINT queries_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600))),
    CONSTRAINT queries_population_hash_check CHECK ((population_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT queries_q_check CHECK (((char_length(q) >= 1) AND (char_length(q) <= 200))),
    CONSTRAINT queries_reading_check CHECK (((jsonb_typeof(reading) = 'object'::text) AND (octet_length((reading)::text) <= 4096))),
    CONSTRAINT queries_size_check CHECK ((size >= 0))
);

--
-- Name: quota; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.quota (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    free_total integer NOT NULL,
    weekly integer NOT NULL,
    space_daily integer NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    letters_auto boolean DEFAULT false NOT NULL,
    subscriptions_max integer DEFAULT 1 NOT NULL,
    collects_daily integer DEFAULT 30 NOT NULL,
    requests_open integer DEFAULT 3 NOT NULL,
    CONSTRAINT quota_collects_daily_check CHECK (((collects_daily >= 0) AND (collects_daily <= 1000))),
    CONSTRAINT quota_free_total_check CHECK (((free_total >= 0) AND (free_total <= 10000))),
    CONSTRAINT quota_requests_open_check CHECK (((requests_open >= 0) AND (requests_open <= 20))),
    CONSTRAINT quota_space_daily_check CHECK (((space_daily >= 0) AND (space_daily <= 100000))),
    CONSTRAINT quota_subscriptions_max_check CHECK (((subscriptions_max >= 0) AND (subscriptions_max <= 20))),
    CONSTRAINT quota_weekly_check CHECK (((weekly >= 0) AND (weekly <= 1000)))
);

--
-- Name: reader_sessions; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.reader_sessions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    reader_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reader_sessions_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);

--
-- Name: readers; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.readers (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    email text,
    email_key text,
    terms_version integer NOT NULL,
    privacy_version integer NOT NULL,
    left_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT readers_email_check CHECK ((char_length(email) <= 254)),
    CONSTRAINT readers_email_key_check CHECK ((char_length(email_key) <= 254)),
    CONSTRAINT readers_left CHECK (((left_at IS NULL) = ((email IS NOT NULL) AND (email_key IS NOT NULL)))),
    CONSTRAINT readers_privacy_version_check CHECK ((privacy_version >= 1)),
    CONSTRAINT readers_terms_version_check CHECK ((terms_version >= 1))
);

--
-- Name: rules; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.rules (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    term text NOT NULL,
    value jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_by text NOT NULL,
    task_id uuid,
    helpful integer DEFAULT 0 NOT NULL,
    harmful integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rules_created_by_check CHECK ((created_by = ANY (ARRAY['owner'::text, 'ai'::text]))),
    CONSTRAINT rules_harmful_check CHECK ((harmful >= 0)),
    CONSTRAINT rules_helpful_check CHECK ((helpful >= 0)),
    CONSTRAINT rules_kind_check CHECK ((kind = ANY (ARRAY['synonym'::text, 'region'::text, 'when'::text, 'category'::text, 'stop'::text, 'relate'::text]))),
    CONSTRAINT rules_status_check CHECK ((status = ANY (ARRAY['candidate'::text, 'active'::text, 'retired'::text]))),
    CONSTRAINT rules_term_check CHECK (((char_length(term) >= 1) AND (char_length(term) <= 60))),
    CONSTRAINT rules_value_check CHECK (((jsonb_typeof(value) = 'object'::text) AND (octet_length((value)::text) <= 2048)))
);

--
-- Name: subscriptions; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.subscriptions (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    reader_id uuid NOT NULL,
    q text NOT NULL,
    key text NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    region text DEFAULT ''::text NOT NULL,
    cadence text NOT NULL,
    format text NOT NULL,
    collect_id uuid,
    status text DEFAULT 'active'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    stopped_at timestamp with time zone,
    CONSTRAINT subscriptions_cadence_check CHECK ((cadence = ANY (ARRAY['daily'::text, 'weekly'::text, 'once'::text]))),
    CONSTRAINT subscriptions_category_check CHECK ((char_length(category) <= 30)),
    CONSTRAINT subscriptions_format_check CHECK ((format = ANY (ARRAY['newsletter'::text, 'list'::text, 'calendar'::text]))),
    CONSTRAINT subscriptions_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600))),
    CONSTRAINT subscriptions_once CHECK (((cadence = 'once'::text) = (collect_id IS NOT NULL))),
    CONSTRAINT subscriptions_once_newsletter CHECK (((cadence <> 'once'::text) OR (format = 'newsletter'::text))),
    CONSTRAINT subscriptions_q_check CHECK (((char_length(q) >= 1) AND (char_length(q) <= 200))),
    CONSTRAINT subscriptions_region_check CHECK (((region = ''::text) OR (region ~ '^[0-9]{2,10}$'::text))),
    CONSTRAINT subscriptions_status_check CHECK ((status = ANY (ARRAY['active'::text, 'stopped'::text, 'done'::text])))
);

--
-- Name: terms; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.terms (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    kind text NOT NULL,
    version integer NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT terms_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 50000))),
    CONSTRAINT terms_kind_check CHECK ((kind = ANY (ARRAY['terms'::text, 'privacy'::text]))),
    CONSTRAINT terms_version_check CHECK ((version >= 1))
);

--
-- Name: topics; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.topics (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    category text NOT NULL,
    region text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'candidate'::text NOT NULL,
    created_by text NOT NULL,
    requests integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT topics_category_check CHECK (((char_length(category) >= 1) AND (char_length(category) <= 30))),
    CONSTRAINT topics_created_by_check CHECK ((created_by = ANY (ARRAY['owner'::text, 'ai'::text]))),
    CONSTRAINT topics_region_check CHECK (((region = ''::text) OR (region ~ '^[0-9]{2,10}$'::text))),
    CONSTRAINT topics_requests_check CHECK ((requests >= 0)),
    CONSTRAINT topics_status_check CHECK ((status = ANY (ARRAY['candidate'::text, 'active'::text, 'retired'::text])))
);

--
-- Name: trials; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.trials (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    add_rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    retire_rule_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    weights jsonb,
    why text NOT NULL,
    status text DEFAULT 'comparing'::text NOT NULL,
    skip_pilot boolean DEFAULT false NOT NULL,
    compare jsonb,
    pilot jsonb,
    created_by text NOT NULL,
    task_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT trials_add_rules_check CHECK (((jsonb_typeof(add_rules) = 'array'::text) AND (jsonb_array_length(add_rules) <= 20))),
    CONSTRAINT trials_created_by_check CHECK ((created_by = ANY (ARRAY['owner'::text, 'ai'::text]))),
    CONSTRAINT trials_pilot_owner CHECK (((NOT skip_pilot) OR (created_by = 'owner'::text))),
    CONSTRAINT trials_retire_rule_ids_check CHECK ((cardinality(retire_rule_ids) <= 20)),
    CONSTRAINT trials_something CHECK (((jsonb_array_length(add_rules) > 0) OR (cardinality(retire_rule_ids) > 0) OR (weights IS NOT NULL))),
    CONSTRAINT trials_status_check CHECK ((status = ANY (ARRAY['comparing'::text, 'piloting'::text, 'won'::text, 'lost'::text, 'adopted'::text, 'dropped'::text]))),
    CONSTRAINT trials_weights_check CHECK (((weights IS NULL) OR (jsonb_typeof(weights) = 'object'::text))),
    CONSTRAINT trials_why_check CHECK (((char_length(why) >= 1) AND (char_length(why) <= 500)))
);

--
-- Name: uses; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.uses (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    reader_id uuid NOT NULL,
    key text NOT NULL,
    article_id uuid NOT NULL,
    paid_by text NOT NULL,
    week_start date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT uses_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600))),
    CONSTRAINT uses_paid_by_check CHECK ((paid_by = ANY (ARRAY['free'::text, 'weekly'::text])))
);

--
-- Name: weights; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.weights (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    seq integer NOT NULL,
    "values" jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT weights_created_by_check CHECK ((created_by = ANY (ARRAY['owner'::text, 'ai'::text]))),
    CONSTRAINT weights_seq_check CHECK ((seq >= 1)),
    CONSTRAINT weights_values_check CHECK (((jsonb_typeof("values") = 'object'::text) AND (octet_length(("values")::text) <= 2048)))
);

--
-- Name: writes; Type: TABLE; Schema: search; Owner: -
--

CREATE TABLE search.writes (
    id uuid DEFAULT platform.uuid_v7() NOT NULL,
    space_id uuid NOT NULL,
    key text NOT NULL,
    population_hash text NOT NULL,
    mode text NOT NULL,
    base_article_id uuid,
    reader_id uuid,
    status text DEFAULT 'writing'::text NOT NULL,
    tries integer DEFAULT 0 NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    article_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT writes_diff CHECK (((mode = 'diff'::text) = (base_article_id IS NOT NULL))),
    CONSTRAINT writes_done CHECK (((status = 'done'::text) = (article_id IS NOT NULL))),
    CONSTRAINT writes_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT writes_key_check CHECK (((char_length(key) >= 1) AND (char_length(key) <= 600))),
    CONSTRAINT writes_mode_check CHECK ((mode = ANY (ARRAY['new'::text, 'diff'::text]))),
    CONSTRAINT writes_population_hash_check CHECK ((population_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT writes_status_check CHECK ((status = ANY (ARRAY['writing'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT writes_tries_check CHECK (((tries >= 0) AND (tries <= 10)))
);

--
-- Name: app_code_versions app_code_versions_pkey; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.app_code_versions
    ADD CONSTRAINT app_code_versions_pkey PRIMARY KEY (id);

--
-- Name: app_code_versions app_code_versions_run; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.app_code_versions
    ADD CONSTRAINT app_code_versions_run UNIQUE (app_id, run_id);

--
-- Name: app_code_versions app_code_versions_seq; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.app_code_versions
    ADD CONSTRAINT app_code_versions_seq UNIQUE (app_id, seq);

--
-- Name: apps apps_domain_key; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.apps
    ADD CONSTRAINT apps_domain_key UNIQUE (domain);

--
-- Name: apps apps_pkey; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.apps
    ADD CONSTRAINT apps_pkey PRIMARY KEY (id);

--
-- Name: apps apps_space_id_slug_key; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.apps
    ADD CONSTRAINT apps_space_id_slug_key UNIQUE (space_id, slug);

--
-- Name: page_revisions page_revisions_pkey; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.page_revisions
    ADD CONSTRAINT page_revisions_pkey PRIMARY KEY (id);

--
-- Name: page_revisions page_revisions_run; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.page_revisions
    ADD CONSTRAINT page_revisions_run UNIQUE (page_id, run_id);

--
-- Name: page_revisions page_revisions_seq; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.page_revisions
    ADD CONSTRAINT page_revisions_seq UNIQUE (page_id, seq);

--
-- Name: pages pages_name_unique; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.pages
    ADD CONSTRAINT pages_name_unique UNIQUE (space_id, name);

--
-- Name: pages pages_pkey; Type: CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.pages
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
-- Name: app_files app_files_pkey; Type: CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_files
    ADD CONSTRAINT app_files_pkey PRIMARY KEY (id);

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
-- Name: articles articles_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.articles
    ADD CONSTRAINT articles_pkey PRIMARY KEY (id);

--
-- Name: articles articles_space_id_key_population_hash_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.articles
    ADD CONSTRAINT articles_space_id_key_population_hash_key UNIQUE (space_id, key, population_hash);

--
-- Name: cards cards_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.cards
    ADD CONSTRAINT cards_pkey PRIMARY KEY (id);

--
-- Name: clicks clicks_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.clicks
    ADD CONSTRAINT clicks_pkey PRIMARY KEY (id);

--
-- Name: clicks clicks_query_id_card_id_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.clicks
    ADD CONSTRAINT clicks_query_id_card_id_key UNIQUE (query_id, card_id);

--
-- Name: collects collects_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.collects
    ADD CONSTRAINT collects_pkey PRIMARY KEY (id);

--
-- Name: deliveries deliveries_issue_id_subscription_id_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.deliveries
    ADD CONSTRAINT deliveries_issue_id_subscription_id_key UNIQUE (issue_id, subscription_id);

--
-- Name: deliveries deliveries_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.deliveries
    ADD CONSTRAINT deliveries_pkey PRIMARY KEY (id);

--
-- Name: feeds feeds_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.feeds
    ADD CONSTRAINT feeds_pkey PRIMARY KEY (id);

--
-- Name: feeds feeds_space_id_name_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.feeds
    ADD CONSTRAINT feeds_space_id_name_key UNIQUE (space_id, name);

--
-- Name: goldens goldens_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.goldens
    ADD CONSTRAINT goldens_pkey PRIMARY KEY (id);

--
-- Name: issue_images issue_images_issue_id_page_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.issue_images
    ADD CONSTRAINT issue_images_issue_id_page_key UNIQUE (issue_id, page);

--
-- Name: issue_images issue_images_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.issue_images
    ADD CONSTRAINT issue_images_pkey PRIMARY KEY (id);

--
-- Name: issues issues_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.issues
    ADD CONSTRAINT issues_pkey PRIMARY KEY (id);

--
-- Name: judgments judgments_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.judgments
    ADD CONSTRAINT judgments_pkey PRIMARY KEY (id);

--
-- Name: loop_runs loop_runs_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.loop_runs
    ADD CONSTRAINT loop_runs_pkey PRIMARY KEY (id);

--
-- Name: loop_runs loop_runs_space_id_kind_day_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.loop_runs
    ADD CONSTRAINT loop_runs_space_id_kind_day_key UNIQUE (space_id, kind, day);

--
-- Name: populations populations_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.populations
    ADD CONSTRAINT populations_pkey PRIMARY KEY (id);

--
-- Name: populations populations_space_id_hash_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.populations
    ADD CONSTRAINT populations_space_id_hash_key UNIQUE (space_id, hash);

--
-- Name: queries queries_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.queries
    ADD CONSTRAINT queries_pkey PRIMARY KEY (id);

--
-- Name: quota quota_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.quota
    ADD CONSTRAINT quota_pkey PRIMARY KEY (id);

--
-- Name: quota quota_space_id_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.quota
    ADD CONSTRAINT quota_space_id_key UNIQUE (space_id);

--
-- Name: reader_sessions reader_sessions_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.reader_sessions
    ADD CONSTRAINT reader_sessions_pkey PRIMARY KEY (id);

--
-- Name: readers readers_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.readers
    ADD CONSTRAINT readers_pkey PRIMARY KEY (id);

--
-- Name: rules rules_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.rules
    ADD CONSTRAINT rules_pkey PRIMARY KEY (id);

--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);

--
-- Name: terms terms_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.terms
    ADD CONSTRAINT terms_pkey PRIMARY KEY (id);

--
-- Name: terms terms_space_id_kind_version_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.terms
    ADD CONSTRAINT terms_space_id_kind_version_key UNIQUE (space_id, kind, version);

--
-- Name: topics topics_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.topics
    ADD CONSTRAINT topics_pkey PRIMARY KEY (id);

--
-- Name: topics topics_space_id_category_region_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.topics
    ADD CONSTRAINT topics_space_id_category_region_key UNIQUE (space_id, category, region);

--
-- Name: trials trials_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.trials
    ADD CONSTRAINT trials_pkey PRIMARY KEY (id);

--
-- Name: uses uses_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.uses
    ADD CONSTRAINT uses_pkey PRIMARY KEY (id);

--
-- Name: uses uses_reader_id_key_week_start_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.uses
    ADD CONSTRAINT uses_reader_id_key_week_start_key UNIQUE (reader_id, key, week_start);

--
-- Name: weights weights_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.weights
    ADD CONSTRAINT weights_pkey PRIMARY KEY (id);

--
-- Name: weights weights_space_id_seq_key; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.weights
    ADD CONSTRAINT weights_space_id_seq_key UNIQUE (space_id, seq);

--
-- Name: writes writes_pkey; Type: CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.writes
    ADD CONSTRAINT writes_pkey PRIMARY KEY (id);

--
-- Name: apps_one_home; Type: INDEX; Schema: app; Owner: -
--

CREATE UNIQUE INDEX apps_one_home ON app.apps USING btree (space_id) WHERE home;

--
-- Name: apps_order_idx; Type: INDEX; Schema: app; Owner: -
--

CREATE INDEX apps_order_idx ON app.apps USING btree (space_id, sort, created_at);

--
-- Name: pages_app_idx; Type: INDEX; Schema: app; Owner: -
--

CREATE INDEX pages_app_idx ON app.pages USING btree (app_id) WHERE (app_id IS NOT NULL);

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
-- Name: app_files_app_hash; Type: INDEX; Schema: community; Owner: -
--

CREATE UNIQUE INDEX app_files_app_hash ON community.app_files USING btree (app_id, blob_hash);

--
-- Name: app_files_member; Type: INDEX; Schema: community; Owner: -
--

CREATE INDEX app_files_member ON community.app_files USING btree (member_id) WHERE (member_id IS NOT NULL);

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
-- Name: articles_key; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX articles_key ON search.articles USING btree (space_id, key, created_at DESC);

--
-- Name: articles_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX articles_space ON search.articles USING btree (space_id, created_at DESC);

--
-- Name: cards_collect; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX cards_collect ON search.cards USING btree (collect_id) WHERE (collect_id IS NOT NULL);

--
-- Name: cards_digest; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX cards_digest ON search.cards USING btree (space_id, digest);

--
-- Name: cards_feed; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX cards_feed ON search.cards USING btree (feed_id) WHERE (feed_id IS NOT NULL);

--
-- Name: cards_grep; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX cards_grep ON search.cards USING gin (grep_text public.gin_bigm_ops);

--
-- Name: cards_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX cards_space ON search.cards USING btree (space_id, created_at DESC);

--
-- Name: collects_daily_key; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX collects_daily_key ON search.collects USING btree (space_id, key, slot) WHERE ((why = 'daily'::text) AND (topic_id IS NULL));

--
-- Name: collects_daily_topic; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX collects_daily_topic ON search.collects USING btree (topic_id, slot) WHERE ((why = 'daily'::text) AND (topic_id IS NOT NULL));

--
-- Name: collects_running_key; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX collects_running_key ON search.collects USING btree (space_id, key) WHERE ((status = 'collecting'::text) AND (topic_id IS NULL));

--
-- Name: collects_running_topic; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX collects_running_topic ON search.collects USING btree (topic_id) WHERE ((status = 'collecting'::text) AND (topic_id IS NOT NULL));

--
-- Name: collects_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX collects_space ON search.collects USING btree (space_id, created_at DESC);

--
-- Name: deliveries_pending; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX deliveries_pending ON search.deliveries USING btree (space_id, created_at) WHERE (status = 'pending'::text);

--
-- Name: feeds_topic; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX feeds_topic ON search.feeds USING btree (topic_id);

--
-- Name: goldens_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX goldens_space ON search.goldens USING btree (space_id, status, created_at DESC);

--
-- Name: issues_origin_once; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX issues_origin_once ON search.issues USING btree (space_id, origin_ref) WHERE (origin_ref IS NOT NULL);

--
-- Name: issues_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX issues_space ON search.issues USING btree (space_id, status, created_at DESC);

--
-- Name: issues_stream_slot; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX issues_stream_slot ON search.issues USING btree (space_id, key, cadence, format, slot) WHERE (origin = 'search'::text);

--
-- Name: judgments_key; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX judgments_key ON search.judgments USING btree (space_id, key, card_id, created_at DESC);

--
-- Name: judgments_recent; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX judgments_recent ON search.judgments USING btree (space_id, created_at DESC);

--
-- Name: queries_key; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX queries_key ON search.queries USING btree (space_id, key);

--
-- Name: queries_recent; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX queries_recent ON search.queries USING btree (space_id, created_at DESC);

--
-- Name: queries_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX queries_space ON search.queries USING btree (space_id, created_at DESC);

--
-- Name: queries_trial; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX queries_trial ON search.queries USING btree (trial_id, arm) WHERE (trial_id IS NOT NULL);

--
-- Name: reader_sessions_reader; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX reader_sessions_reader ON search.reader_sessions USING btree (reader_id) WHERE (ended_at IS NULL);

--
-- Name: reader_sessions_token; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX reader_sessions_token ON search.reader_sessions USING btree (token_hash);

--
-- Name: readers_email; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX readers_email ON search.readers USING btree (space_id, email_key) WHERE (left_at IS NULL);

--
-- Name: readers_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX readers_space ON search.readers USING btree (space_id, created_at DESC);

--
-- Name: rules_active; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX rules_active ON search.rules USING btree (space_id, kind, term) WHERE (status = 'active'::text);

--
-- Name: rules_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX rules_space ON search.rules USING btree (space_id, kind, created_at DESC);

--
-- Name: subscriptions_reader; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX subscriptions_reader ON search.subscriptions USING btree (reader_id, status);

--
-- Name: subscriptions_stream; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX subscriptions_stream ON search.subscriptions USING btree (space_id, key, cadence, format) WHERE (status = 'active'::text);

--
-- Name: trials_open; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX trials_open ON search.trials USING btree (space_id) WHERE (status = ANY (ARRAY['comparing'::text, 'piloting'::text, 'won'::text]));

--
-- Name: trials_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX trials_space ON search.trials USING btree (space_id, created_at DESC);

--
-- Name: uses_reader; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX uses_reader ON search.uses USING btree (reader_id, week_start);

--
-- Name: writes_running; Type: INDEX; Schema: search; Owner: -
--

CREATE UNIQUE INDEX writes_running ON search.writes USING btree (space_id, key, population_hash) WHERE (status = 'writing'::text);

--
-- Name: writes_space; Type: INDEX; Schema: search; Owner: -
--

CREATE INDEX writes_space ON search.writes USING btree (space_id, created_at DESC);

--
-- Name: app_code_versions app_code_versions_append_only; Type: TRIGGER; Schema: app; Owner: -
--

CREATE TRIGGER app_code_versions_append_only BEFORE DELETE OR UPDATE ON app.app_code_versions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: page_revisions page_revisions_append_only; Type: TRIGGER; Schema: app; Owner: -
--

CREATE TRIGGER page_revisions_append_only BEFORE DELETE OR UPDATE ON app.page_revisions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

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
-- Name: articles articles_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER articles_append_only BEFORE DELETE OR UPDATE ON search.articles FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: cards cards_fixed; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER cards_fixed BEFORE DELETE OR UPDATE ON search.cards FOR EACH ROW EXECUTE FUNCTION search.cards_fixed();

--
-- Name: clicks clicks_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER clicks_append_only BEFORE DELETE OR UPDATE ON search.clicks FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: issue_images issue_images_fixed; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER issue_images_fixed BEFORE DELETE OR UPDATE ON search.issue_images FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: judgments judgments_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER judgments_append_only BEFORE DELETE OR UPDATE ON search.judgments FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: populations populations_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER populations_append_only BEFORE DELETE OR UPDATE ON search.populations FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: queries queries_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER queries_append_only BEFORE DELETE OR UPDATE ON search.queries FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: reader_sessions reader_sessions_retired; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER reader_sessions_retired BEFORE INSERT OR DELETE OR UPDATE ON search.reader_sessions FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: readers readers_retired; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER readers_retired BEFORE INSERT OR DELETE OR UPDATE ON search.readers FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: terms terms_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER terms_append_only BEFORE DELETE OR UPDATE ON search.terms FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: uses uses_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER uses_append_only BEFORE DELETE OR UPDATE ON search.uses FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: weights weights_append_only; Type: TRIGGER; Schema: search; Owner: -
--

CREATE TRIGGER weights_append_only BEFORE DELETE OR UPDATE ON search.weights FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

--
-- Name: page_revisions page_revisions_page_id_fkey; Type: FK CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.page_revisions
    ADD CONSTRAINT page_revisions_page_id_fkey FOREIGN KEY (page_id) REFERENCES app.pages(id);

--
-- Name: pages pages_app_id_fkey; Type: FK CONSTRAINT; Schema: app; Owner: -
--

ALTER TABLE ONLY app.pages
    ADD CONSTRAINT pages_app_id_fkey FOREIGN KEY (app_id) REFERENCES app.apps(id) ON DELETE RESTRICT;

--
-- Name: account_sessions account_sessions_account_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.account_sessions
    ADD CONSTRAINT account_sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES community.accounts(id) ON DELETE CASCADE;

--
-- Name: app_files app_files_member_id_fkey; Type: FK CONSTRAINT; Schema: community; Owner: -
--

ALTER TABLE ONLY community.app_files
    ADD CONSTRAINT app_files_member_id_fkey FOREIGN KEY (member_id) REFERENCES community.members(id);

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
-- Name: articles articles_base_article_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.articles
    ADD CONSTRAINT articles_base_article_id_fkey FOREIGN KEY (base_article_id) REFERENCES search.articles(id);

--
-- Name: cards cards_collect_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.cards
    ADD CONSTRAINT cards_collect_id_fkey FOREIGN KEY (collect_id) REFERENCES search.collects(id);

--
-- Name: cards cards_feed_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.cards
    ADD CONSTRAINT cards_feed_id_fkey FOREIGN KEY (feed_id) REFERENCES search.feeds(id);

--
-- Name: cards cards_replaced_by_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.cards
    ADD CONSTRAINT cards_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES search.cards(id);

--
-- Name: clicks clicks_card_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.clicks
    ADD CONSTRAINT clicks_card_id_fkey FOREIGN KEY (card_id) REFERENCES search.cards(id);

--
-- Name: clicks clicks_query_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.clicks
    ADD CONSTRAINT clicks_query_id_fkey FOREIGN KEY (query_id) REFERENCES search.queries(id);

--
-- Name: collects collects_topic_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.collects
    ADD CONSTRAINT collects_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES search.topics(id);

--
-- Name: deliveries deliveries_issue_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.deliveries
    ADD CONSTRAINT deliveries_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES search.issues(id);

--
-- Name: deliveries deliveries_subscription_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.deliveries
    ADD CONSTRAINT deliveries_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES search.subscriptions(id);

--
-- Name: feeds feeds_topic_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.feeds
    ADD CONSTRAINT feeds_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES search.topics(id);

--
-- Name: issue_images issue_images_issue_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.issue_images
    ADD CONSTRAINT issue_images_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES search.issues(id);

--
-- Name: issues issues_article_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.issues
    ADD CONSTRAINT issues_article_id_fkey FOREIGN KEY (article_id) REFERENCES search.articles(id);

--
-- Name: issues issues_collect_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.issues
    ADD CONSTRAINT issues_collect_id_fkey FOREIGN KEY (collect_id) REFERENCES search.collects(id);

--
-- Name: issues issues_write_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.issues
    ADD CONSTRAINT issues_write_id_fkey FOREIGN KEY (write_id) REFERENCES search.writes(id);

--
-- Name: judgments judgments_card_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.judgments
    ADD CONSTRAINT judgments_card_id_fkey FOREIGN KEY (card_id) REFERENCES search.cards(id);

--
-- Name: populations populations_trial_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.populations
    ADD CONSTRAINT populations_trial_id_fkey FOREIGN KEY (trial_id) REFERENCES search.trials(id);

--
-- Name: queries queries_trial_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.queries
    ADD CONSTRAINT queries_trial_id_fkey FOREIGN KEY (trial_id) REFERENCES search.trials(id);

--
-- Name: reader_sessions reader_sessions_reader_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.reader_sessions
    ADD CONSTRAINT reader_sessions_reader_id_fkey FOREIGN KEY (reader_id) REFERENCES search.readers(id);

--
-- Name: subscriptions subscriptions_collect_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.subscriptions
    ADD CONSTRAINT subscriptions_collect_id_fkey FOREIGN KEY (collect_id) REFERENCES search.collects(id);

--
-- Name: uses uses_article_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.uses
    ADD CONSTRAINT uses_article_id_fkey FOREIGN KEY (article_id) REFERENCES search.articles(id);

--
-- Name: writes writes_article_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.writes
    ADD CONSTRAINT writes_article_id_fkey FOREIGN KEY (article_id) REFERENCES search.articles(id);

--
-- Name: writes writes_base_article_id_fkey; Type: FK CONSTRAINT; Schema: search; Owner: -
--

ALTER TABLE ONLY search.writes
    ADD CONSTRAINT writes_base_article_id_fkey FOREIGN KEY (base_article_id) REFERENCES search.articles(id);

--
-- PostgreSQL database dump complete
--
