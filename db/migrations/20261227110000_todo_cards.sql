-- migrate:up
-- 할 일 카드 (2026-12-27, docs/허브.md 8q장): Moda가 새 쪽지를 읽고 만들고, 사람이 시작을 누르면 그 일만 하는 새 대화가 열린다.
-- 읽은 글의 본문은 없다: 할 일 · 근거(보낸 사람 · 제목) · 볼 코드의 자리만
CREATE TABLE task.todo_cards (
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  -- 카드가 나온 대화와 그 회차의 일
  chat_id uuid NOT NULL REFERENCES task.chats (id),
  task_id uuid NOT NULL REFERENCES task.tasks (id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  detail text NOT NULL CHECK (char_length(detail) BETWEEN 1 AND 1000),
  -- [{ who, title }] 이 일이 나온 글
  sources jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(sources) = 'array'),
  -- [{ path, line }] 볼 코드
  places jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(places) = 'array'),
  -- [{ text, taskId, at }] 뒤에 온 같은 일의 글로 덧붙인 말
  notes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(notes) = 'array'),
  -- 일할 컴퓨터 (hub.hubs, 모듈이 달라 외래키 없음)와 폴더. 나온 대화의 것이고 시작할 때 바꿀 수 있다
  hub_id uuid,
  folder text CHECK (char_length(folder) BETWEEN 1 AND 500),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'started', 'dropped', 'done')),
  -- 시작해서 열린 대화
  started_chat_id uuid REFERENCES task.chats (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT todo_cards_started CHECK ((state IN ('started', 'done')) = (started_chat_id IS NOT NULL))
);
CREATE INDEX todo_cards_chat ON task.todo_cards (chat_id, created_at);
CREATE INDEX todo_cards_task ON task.todo_cards (task_id);
CREATE INDEX todo_cards_started_chat ON task.todo_cards (started_chat_id) WHERE started_chat_id IS NOT NULL;
CREATE INDEX todo_cards_live ON task.todo_cards (space_id, created_at) WHERE state IN ('open', 'started');

-- migrate:down
DROP TABLE task.todo_cards;
