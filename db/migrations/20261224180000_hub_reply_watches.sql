-- migrate:up
-- V5b 답장 오면 이어서 답하기 (2026-12-24, docs/허브.md 5z-3장).
-- 그 컴퓨터의 앱이 메신저 대화창 하나를 지켜보다가 상대의 새 말이 오면 이 세션의 Moda를 깨운다.
-- 원본은 앱이고 여기에는 모습만 남는다: 누구를 · 언제까지 · 지금 무엇을 기다리는지. 읽은 말과 쓴 답은 오지 않는다
CREATE TABLE hub.reply_watches (
  -- 앱이 정한 id
  id uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 이 지켜보기를 연 세션 (task.chats의 id를 값으로만)
  chat_id uuid NOT NULL,
  -- 지금 이 대화를 맡은 일. 깨울 때마다 새 일이 된다. 사람이 누른 답은 이 일의 이름으로 나간다
  task_id uuid NOT NULL,
  app text NOT NULL CHECK (char_length(app) BETWEEN 1 AND 100),
  partner text NOT NULL CHECK (char_length(partner) BETWEEN 1 AND 80),
  state text NOT NULL CHECK (state IN ('watching', 'paused', 'heard', 'drafted', 'sending', 'stopped')),
  -- 쉬는 까닭 · 끝난 까닭 (앱의 말 그대로)
  reason text CHECK (char_length(reason) <= 40),
  -- 몇 번째 깨움인가 · 보낸 답의 수와 한도
  turn integer NOT NULL DEFAULT 0 CHECK (turn >= 0),
  replies integer NOT NULL DEFAULT 0 CHECK (replies >= 0),
  replies_max integer NOT NULL CHECK (replies_max BETWEEN 1 AND 10),
  until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX reply_watches_chat ON hub.reply_watches (chat_id, id);
CREATE INDEX reply_watches_live ON hub.reply_watches (hub_id) WHERE state <> 'stopped';

-- migrate:down
DROP TABLE hub.reply_watches;
