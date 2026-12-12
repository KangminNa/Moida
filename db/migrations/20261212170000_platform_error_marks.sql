-- migrate:up
-- 오류 모으기 (스스로 고치기 1단계, 2026-12-12): 서버의 오류를 지문으로 묶어 한 줄씩 센다. AI 없이 서버가 남긴다.
-- 곳(source): http(REST의 5xx) · mcp(도구의 5xx · 알 수 없는 오류) · event(8번 실패해 멈춘 이벤트) · task(실패한 일)
-- 글(message · stack)은 비밀값 · 개인정보 · 긴 따옴표 글 · id · 숫자를 지운 뒤에 남긴다. 스택은 우리 코드의 줄만
-- 상태: open(새로 · 다시) → fixing(Moda가 고치는 중, 메모에 PR) → fixed(배포 뒤 조용함) · ignored(우리 코드 탓이 아님)
-- 고친 뒤 다시 나면 open으로 돌아가고 round가 오른다 (Moda에게 다시 간다). 같은 공간 · 지문은 한 줄
CREATE TABLE platform.error_marks (
    id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
    space_id uuid,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    source text NOT NULL CHECK (source IN ('http', 'mcp', 'event', 'task')),
    place text NOT NULL CHECK (char_length(place) <= 200),
    code text NOT NULL CHECK (char_length(code) <= 80),
    message text NOT NULL CHECK (char_length(message) <= 500),
    stack text NOT NULL DEFAULT '' CHECK (char_length(stack) <= 4000),
    count integer NOT NULL DEFAULT 1 CHECK (count >= 1),
    round integer NOT NULL DEFAULT 1 CHECK (round >= 1),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fixing', 'fixed', 'ignored')),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
    settled_by text CHECK (settled_by IN ('owner', 'agent', 'system')),
    settled_at timestamp with time zone,
    first_at timestamp with time zone DEFAULT now() NOT NULL,
    last_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT error_marks_one UNIQUE NULLS NOT DISTINCT (space_id, fingerprint)
);
CREATE INDEX error_marks_status ON platform.error_marks (status, last_at DESC);

-- migrate:down
DROP TABLE platform.error_marks;
