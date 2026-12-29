-- migrate:up
-- 코드 작업의 화면 확인 (2026-12-29, docs/허브.md 5d-3장): 작업이 켠 개발 서버의 페이지를 고치기 전과 뒤에 찍은 사진.
-- 사진 한 장 = 한 줄. 내용은 platform.blobs에 두고 7일이 지나면 보이지 않으며 청소가 내용을 지운다
CREATE TABLE hub.page_shots (
  id uuid DEFAULT platform.uuid_v7() PRIMARY KEY,
  space_id uuid NOT NULL,
  hub_id uuid NOT NULL REFERENCES hub.hubs(id),
  -- 찍은 스크립트. 대화는 그 스크립트의 일에서 서버가 정한다
  script_id uuid NOT NULL REFERENCES hub.scripts(id),
  -- task의 대화 (모듈 사이 외래키 없음)
  chat_id uuid NOT NULL,
  side text NOT NULL CHECK (side IN ('before', 'after')),
  path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 300),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 10000),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 10000),
  -- AI 없이 본 것: 옆으로 넘친 px · 응답 코드 · 콘솔 오류 수 · 막힌 바깥 요청 수 · 아래로 더 있는가
  wide integer NOT NULL CHECK (wide >= 0),
  status integer,
  errors integer NOT NULL CHECK (errors >= 0),
  blocked integer NOT NULL CHECK (blocked >= 0),
  more boolean NOT NULL,
  -- 고친 뒤 사진에만: 고치기 전 사진에서 Moda가 본 문제 한 줄
  note text CHECK (char_length(note) BETWEEN 1 AND 120),
  mime text NOT NULL,
  blob_hash text NOT NULL CHECK (blob_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX page_shots_chat ON hub.page_shots (chat_id, id);
CREATE INDEX page_shots_blob ON hub.page_shots (blob_hash);

-- migrate:down
DROP TABLE hub.page_shots;
