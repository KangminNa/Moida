-- migrate:up
-- Q1 앞 대화로 푼 뜻 (docs/세션.md 10장): 빠른 모델이 "그건 왜 없앴더라?"를 앞 대화로 푼 한 문장. 대화 화면의 계획 칩에 보인다.
-- 앞 대화가 없었거나 점수로 고른 계획은 null
ALTER TABLE session.plans
  ADD COLUMN reading text CONSTRAINT plans_reading CHECK (char_length(reading) BETWEEN 1 AND 200);

-- migrate:down
ALTER TABLE session.plans DROP COLUMN reading;
