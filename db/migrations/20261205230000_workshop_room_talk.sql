-- migrate:up

-- 작업장 대화 예산 (W3c, 작업장.md 14.3): 대화 권한인 회원이 Moda 에이전트와 바로 대화하는 데 쓸 이번 달(UTC) 예산.
-- micros(USD × 100만), null이면 대화가 닫혀 있다. 그 대화의 일은 API 키로 로그인한 엔진으로만 돈다 (원칙 9)
ALTER TABLE workshop.rooms ADD COLUMN talk_budget_micros bigint;
ALTER TABLE workshop.rooms ADD CONSTRAINT rooms_talk_budget
  CHECK (talk_budget_micros IS NULL OR talk_budget_micros BETWEEN 1 AND 1000000000);

-- migrate:down

ALTER TABLE workshop.rooms DROP CONSTRAINT rooms_talk_budget;
ALTER TABLE workshop.rooms DROP COLUMN talk_budget_micros;
