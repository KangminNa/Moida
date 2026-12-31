-- migrate:up
-- 알림을 내가 있는 곳으로만 보낸다 (2026-12-31, docs/허브.md 5p-9).
-- 관리자의 컴퓨터마다 마지막으로 쓴 때. 푸시는 에이전트 프로세스가 보내므로 서버 프로세스의 메모리에 있던 것을 표에 둔다.
-- platform은 place가 무엇의 id인지 모른다 (허브가 적는다)
CREATE TABLE platform.desk_uses (
  place uuid PRIMARY KEY,
  space_id uuid NOT NULL,
  used_at timestamptz NOT NULL,
  in_use boolean NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX desk_uses_space ON platform.desk_uses (space_id);

-- 휴대폰 · 태블릿인가. NULL이면 아직 모르는 기기라 지금처럼 바로 받는다
ALTER TABLE platform.push_subscriptions ADD COLUMN phone boolean;

-- 컴퓨터에는 보냈고 휴대폰은 자리를 비울 때까지 미룬 때. 다 다루면 push_sent_at이 찬다
ALTER TABLE platform.notifications ADD COLUMN desk_sent_at timestamptz;

-- migrate:down
ALTER TABLE platform.notifications DROP COLUMN desk_sent_at;
ALTER TABLE platform.push_subscriptions DROP COLUMN phone;
DROP TABLE platform.desk_uses;
