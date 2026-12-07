-- migrate:up
-- GitHub 연결을 대화로 (2026-12-07, docs/코드작업.md 9h): Moda가 대화에서 저장소를 만들거나(create) 이미 다른 저장소가
-- 이어진 프로젝트를 바꾸려 할 때(link) 승인을 거치는 요청 한 줄. 승인 code.repo.create(비공개, Moda) · code.repo.create_public ·
-- code.repo.link(사람)의 대상(code_github_repo_ask)이다. 만들기는 승인 뒤 반복 작업 repo-create가 GitHub에 만들고 결과를 적는다.
-- project_id는 task.projects의 id를 값으로만 (모듈 사이 외래키 없음)
CREATE TABLE code_github.repo_asks (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  asked_by uuid NOT NULL,
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 100),
  kind text NOT NULL CHECK (kind = ANY (ARRAY['create', 'link'])),
  project_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 140),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 350),
  private boolean NOT NULL DEFAULT true,
  repo_id uuid REFERENCES code_github.repos(id),
  status text NOT NULL DEFAULT 'asked' CHECK (status = ANY (ARRAY['asked', 'started', 'done', 'failed', 'dropped'])),
  approval_id uuid,
  claimed_at timestamptz,
  error text CHECK (char_length(error) <= 500),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT repo_asks_once UNIQUE (space_id, asked_by, request_id),
  CONSTRAINT repo_asks_link_repo CHECK (kind = 'create' OR repo_id IS NOT NULL),
  CONSTRAINT repo_asks_approved CHECK (status = ANY (ARRAY['asked', 'dropped']) OR approval_id IS NOT NULL)
);

CREATE INDEX repo_asks_started ON code_github.repo_asks (updated_at) WHERE status = 'started';

-- migrate:down
DROP TABLE code_github.repo_asks;
