-- migrate:up
-- 대화 관리 (Moida 2 S6): 고정한 대화는 목록 맨 위에, 고정한 때가 늦은 것부터. 비어 있으면 고정하지 않은 대화
ALTER TABLE task.chats ADD COLUMN pinned_at timestamptz;

-- migrate:down
ALTER TABLE task.chats DROP COLUMN pinned_at;
