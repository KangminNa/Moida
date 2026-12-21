-- migrate:up
-- 회차 질문의 낱말 (context 계획 C3a, docs/세션.md 10장): 질문 읽기와 같은 규칙으로 뽑은 낱말(16개까지).
-- 세션의 질문 윤곽(회차 낱말의 합)으로 비슷한 질문을 한 세션을 잇고, 낱말마다 그 낱말을 가진 세션 수(df)를 센다.
-- 회차처럼 줄에서 다시 만드는 사본이다: 파서 판 3에서 다시 파싱이 채운다
ALTER TABLE session.turns ADD COLUMN terms text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(terms) <= 16);
CREATE INDEX turns_terms ON session.turns USING gin (terms);

-- migrate:down
DROP INDEX session.turns_terms;
ALTER TABLE session.turns DROP COLUMN terms;
