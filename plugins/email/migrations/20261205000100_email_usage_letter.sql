-- migrate:up
-- 검색 구독 메일 (Moida 3 S5, 플러그인 API 0.27 sendLetter): 메일 사용량에 종류 letter를 더한다 (여러 명에게 가는 메일, 상한의 80% 안)
ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check CHECK (kind IN (
  'code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app', 'list', 'direct', 'letter'));

-- migrate:down
DELETE FROM email.usage WHERE kind = 'letter';
ALTER TABLE email.usage DROP CONSTRAINT usage_kind_check;
ALTER TABLE email.usage ADD CONSTRAINT usage_kind_check CHECK (kind IN (
  'code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app', 'list', 'direct'));
