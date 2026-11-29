-- migrate:up
-- 전달 전 검토 (2026-11-29, 사용자 "대표가 최소한 3번의 검토 이후에 나한테 줘야지"): 대화의 결과는 기계 검사 · QA,
-- 검토자, 대표 확인을 모두 통과해야 카드에 "통과"로 실린다. 떨어지면 고쳐 다시 처음부터 보는 횟수의 한도 (대표에게만 쓴다, 1~5)
ALTER TABLE task.agents ADD COLUMN review_rounds smallint NOT NULL DEFAULT 3
  CHECK (review_rounds BETWEEN 1 AND 5);

-- migrate:down
ALTER TABLE task.agents DROP COLUMN review_rounds;
