-- migrate:up
-- 캘린더 C1 (2026-12-11, docs/기획서.md 결정): 관리자의 일정 · 반복 · 미리 알림과 아침 알림.
-- 일정은 판을 쌓는다 (원칙 2: 만들기 · 고치기 · 지우기마다 event_revisions 한 줄). 지우기는 휴지통(deleted_at)이고 관리자만 한다.
-- AI(Moda)는 자기가 만든 일정만 고친다 (원칙 3, made_by). 반복 펼치기 · 시간대 계산은 서버 한 곳(EventRepeat · WallClock)이고 RRULE을 저장하지 않는다
CREATE SCHEMA calendar;

CREATE TABLE calendar.events (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 200),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  time_zone text NOT NULL CHECK (char_length(time_zone) BETWEEN 1 AND 64),
  -- {"every": "none" | "daily" | "weekly" | "monthly", "weekdays": [1..7](weekly), "until": "YYYY-MM-DD" | null}
  repeat jsonb NOT NULL DEFAULT '{"every": "none"}' CHECK (jsonb_typeof(repeat) = 'object'),
  -- 시작 몇 분 전에 알릴까 (0 = 시작할 때, 7일까지, 셋까지)
  remind_minutes integer[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(remind_minutes) <= 3 AND 0 <= ALL (remind_minutes) AND 10080 >= ALL (remind_minutes)),
  -- task.projects의 id (모듈 사이 외래키 없음)
  project_id uuid,
  made_by text NOT NULL CHECK (made_by IN ('owner', 'moda')),
  -- Moda가 만든 일정이면 그 일 (task.tasks의 id)
  made_by_task uuid,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_request UNIQUE (space_id, request_id),
  CONSTRAINT events_order CHECK (ends_at >= starts_at),
  CONSTRAINT events_made_by_task CHECK ((made_by = 'moda') = (made_by_task IS NOT NULL))
);
-- 기간 읽기 · 미리 알림 작업: 공간의 살아 있는 일정을 시작 순서로 (반복은 시작이 기간 앞이라 따로 거른다)
CREATE INDEX events_space_start ON calendar.events (space_id, starts_at) WHERE deleted_at IS NULL;

CREATE TABLE calendar.event_revisions (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES calendar.events(id),
  revision integer NOT NULL CHECK (revision > 0),
  title text NOT NULL,
  note text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  all_day boolean NOT NULL,
  time_zone text NOT NULL,
  repeat jsonb NOT NULL,
  remind_minutes integer[] NOT NULL,
  project_id uuid,
  deleted boolean NOT NULL DEFAULT false,
  changed_by text NOT NULL CHECK (changed_by IN ('owner', 'moda')),
  changed_by_task uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_revisions_number UNIQUE (event_id, revision)
);
CREATE TRIGGER event_revisions_append_only BEFORE DELETE OR UPDATE ON calendar.event_revisions
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete();

-- 보낸 미리 알림 (일정 · 그 차례의 시작 · 몇 분 전마다 한 번). 미리 알림 작업이 두 번 돌아도 한 번만 알린다
CREATE TABLE calendar.reminder_marks (
  event_id uuid NOT NULL REFERENCES calendar.events(id),
  occurs_at timestamptz NOT NULL,
  minutes integer NOT NULL CHECK (minutes BETWEEN 0 AND 10080),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, occurs_at, minutes)
);

-- 공간마다 한 줄, 없으면 기본값 (아침 알림 8시 · 미리 알림 10분 전 · Asia/Seoul)
CREATE TABLE calendar.settings (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL UNIQUE,
  -- 아침 알림의 하루 중 분 (null = 끔)
  today_at integer CHECK (today_at BETWEEN 0 AND 1439),
  default_remind integer[] NOT NULL DEFAULT '{10}'
    CHECK (cardinality(default_remind) <= 3 AND 0 <= ALL (default_remind) AND 10080 >= ALL (default_remind)),
  time_zone text NOT NULL CHECK (char_length(time_zone) BETWEEN 1 AND 64),
  -- 아침 알림을 보낸 마지막 날 ("YYYY-MM-DD", 시간대 기준). 하루 한 번
  today_sent_on text CHECK (today_sent_on ~ '^\d{4}-\d{2}-\d{2}$'),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- migrate:down
DROP TABLE calendar.settings;
DROP TABLE calendar.reminder_marks;
DROP TABLE calendar.event_revisions;
DROP TABLE calendar.events;
DROP SCHEMA calendar;
