-- migrate:up
-- 캘린더 C4 (2026-12-11): 폰 캘린더가 구독하는 ics 주소. 공간마다 하나, 원문은 만들 때 한 번만 보이고 sha256만 남긴다
ALTER TABLE calendar.settings
  ADD COLUMN feed_token_hash text UNIQUE CHECK (feed_token_hash ~ '^[0-9a-f]{64}$'),
  -- 화면에 보일 앞부분 (moida_cal_ + 4자)
  ADD COLUMN feed_prefix text CHECK (char_length(feed_prefix) BETWEEN 1 AND 32),
  ADD COLUMN feed_made_at timestamptz,
  ADD CONSTRAINT settings_feed_together CHECK (
    (feed_token_hash IS NULL) = (feed_prefix IS NULL) AND (feed_token_hash IS NULL) = (feed_made_at IS NULL)
  );

-- migrate:down
ALTER TABLE calendar.settings
  DROP CONSTRAINT settings_feed_together,
  DROP COLUMN feed_made_at,
  DROP COLUMN feed_prefix,
  DROP COLUMN feed_token_hash;
