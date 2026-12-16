-- migrate:up
-- S1d (2026-12-16, docs/세션.md 6장): 규칙 카드 · 이어 읽기 · 목차가 세션마다 사람 말 · compact 요약 줄을 앞 · 뒤에서 바로 찾는다
CREATE INDEX lines_marks ON session.lines (session_id, role, seq) WHERE role IN ('user', 'summary');

-- migrate:down
DROP INDEX session.lines_marks;
