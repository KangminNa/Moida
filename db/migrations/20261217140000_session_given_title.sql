-- migrate:up
-- S1e (2026-12-16, docs/세션.md 5장): 세션 파일 바깥에서 받은 제목. Codex는 제목(thread_name)을 ~/.codex/session_index.jsonl에 둔다.
-- 다시 파싱하면 title은 원본에서 다시 쓰이지만 이 칸은 남는다. 찾기 · 목차는 이 칸을 먼저 쓴다
ALTER TABLE session.sessions
  ADD COLUMN given_title text CHECK (char_length(given_title) BETWEEN 1 AND 200);

-- migrate:down
ALTER TABLE session.sessions DROP COLUMN given_title;
