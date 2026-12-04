-- migrate:up

-- 일감의 고른 시안 (docs/운영.md 13.4, P4): 디자인 단계에서 디자이너 에이전트가 낸 시안(동작하는 HTML 2~3벌) 가운데
-- 관리자가 대화의 시안 고르기 카드에서 고른 결과물. 개발 단계가 이 시안에서 출발한다.
-- 결과물은 휴지통 기간이 지나면 줄이 지워지므로 외래키 없이 값으로만 가리킨다 (지워졌으면 화면이 "지운 시안"으로 보인다)
ALTER TABLE task.work_items ADD COLUMN design_output_id uuid;

-- migrate:down
ALTER TABLE task.work_items DROP COLUMN design_output_id;
