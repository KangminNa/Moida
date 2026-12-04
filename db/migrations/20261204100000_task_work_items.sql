-- migrate:up

-- 일감 (docs/운영.md 13.3, P3): 프로젝트 안의 일 하나. 기획 → 디자인 → 설계 → 개발 → 테스트 → 검토 → 배포 중
-- 거칠 단계(stages)를 정하고 지금 단계(stage)를 넘긴다. 단계마다 맡긴 일(task.tasks)은 payload.work_item_id로 일감을 가리킨다.
-- 상태: waiting 시작 전 · active 단계 진행 · review 단계를 마쳐 관리자 확인 대기 · done 끝 · dropped 그만둠
CREATE TABLE task.work_items (
  id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  space_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES task.projects (id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('feature', 'bug', 'design', 'refactor', 'chore')),
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'active', 'review', 'done', 'dropped')),
  stage text CHECK (stage IN ('plan', 'design', 'architect', 'build', 'test', 'review', 'ship')),
  -- 값은 stage와 같은 목록 (칸 이름이 겹쳐 생성 파일의 목록은 stage 하나만 쓴다: 개수 조건과 묶어 둔다)
  stages text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(stages) <= 7
      AND stages <@ ARRAY['plan', 'design', 'architect', 'build', 'test', 'review', 'ship']),
  -- 단계 목록을 정한 쪽 (owner 관리자 · agent 기획 에이전트). 에이전트는 비었을 때 한 번만 정한다
  stages_by text CHECK (stages_by IN ('owner', 'agent')),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  done_when text[] NOT NULL DEFAULT '{}' CHECK (cardinality(done_when) <= 10),
  -- 만든 대화 (같은 모듈, 선택)
  chat_id uuid REFERENCES task.chats (id),
  -- 바깥 이슈 주소 (가져온 이슈, 선택. 원본은 Moida, D21)
  issue_url text CHECK (issue_url IS NULL OR (issue_url ~ '^https://' AND char_length(issue_url) <= 500)),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CONSTRAINT work_items_active_stage CHECK (status <> 'active' OR stage IS NOT NULL),
  CONSTRAINT work_items_closed CHECK ((status IN ('done', 'dropped')) = (closed_at IS NOT NULL))
);
CREATE INDEX work_items_project ON task.work_items (project_id, updated_at DESC);
CREATE INDEX work_items_space_open ON task.work_items (space_id, updated_at DESC)
  WHERE status IN ('waiting', 'active', 'review');

-- 일감의 일 (payload.work_item_id): 일감 화면 · 일감 하나의 일 수
CREATE INDEX tasks_work_item ON task.tasks ((payload ->> 'work_item_id'));

-- migrate:down
DROP INDEX task.tasks_work_item;
DROP TABLE task.work_items;
