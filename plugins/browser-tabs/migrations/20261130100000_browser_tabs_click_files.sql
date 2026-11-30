-- migrate:up
-- 승인 뒤 파일 올리기 (2026-11-30, 원칙 7: 파일을 바깥 사이트에 올리는 것도 승인 뒤). AI는 파일 칸 앞에서 멈추고
-- 올릴 결과물(같은 대화의 것, 10개 · 하나에 20MB · 그림 · PDF · 글자)을 적는다. 러너(AI 없음)가 그 칸을 붙잡아 승인을 올리고,
-- 승인되면 그 칸에 그 파일만 넣은 뒤 같은 작업이 이어서 돈다. 칸은 클릭과 같은 줄에 두고 files가 있으면 올리기다.
-- 줄마다 { output_id, name, size, mime }. 비었으면(NULL) 지금까지의 클릭
ALTER TABLE browser_tabs.clicks
  ADD COLUMN files jsonb CHECK (
    files IS NULL OR (jsonb_typeof(files) = 'array' AND jsonb_array_length(files) BETWEEN 1 AND 10)
  );

-- migrate:down
ALTER TABLE browser_tabs.clicks DROP COLUMN files;
