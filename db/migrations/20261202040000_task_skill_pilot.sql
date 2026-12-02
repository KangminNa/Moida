-- migrate:up
-- 스킬 바뀜: 시범 (Moda 2 S4c, docs/운영.md 5.2 · D16 · D17). 에이전트가 낸 스킬 제안이 서버 검사를 지나고 내 승인이 필요한
-- 경우(5.3)가 아니면 새 판을 쌓되 지금 쓰는 판은 그대로 두고 시범 판(pilot_revision)으로 일의 20%에 쓴다. 실제 일이 모이면
-- 지금 판과 견줘 나아졌으면 반영(active_revision = 시범 판), 나빠졌으면 저절로 되돌린다 (시범 판만 비운다). 판은 그대로 남는다
ALTER TABLE task.skills
  ADD COLUMN pilot_revision int CHECK (pilot_revision > 0),
  ADD COLUMN pilot_started_at timestamptz,
  ADD COLUMN pilot_draft_id uuid REFERENCES task.skill_drafts(id),
  ADD CONSTRAINT skills_pilot CHECK ((pilot_revision IS NULL) = (pilot_started_at IS NULL));

-- 시범 중인 제안 (piloting): 결정은 시범이 끝날 때 (반영 adopted · 되돌림 dismissed)
ALTER TABLE task.skill_drafts DROP CONSTRAINT skill_drafts_status_check;
ALTER TABLE task.skill_drafts ADD CONSTRAINT skill_drafts_status_check
  CHECK (status IN ('open', 'piloting', 'adopted', 'dismissed'));
ALTER TABLE task.skill_drafts DROP CONSTRAINT skill_drafts_decided;
ALTER TABLE task.skill_drafts ADD CONSTRAINT skill_drafts_decided
  CHECK ((status IN ('open', 'piloting')) = (decided_at IS NULL));

-- migrate:down
ALTER TABLE task.skill_drafts DROP CONSTRAINT skill_drafts_decided;
ALTER TABLE task.skill_drafts ADD CONSTRAINT skill_drafts_decided CHECK ((status = 'open') = (decided_at IS NULL));
ALTER TABLE task.skill_drafts DROP CONSTRAINT skill_drafts_status_check;
ALTER TABLE task.skill_drafts ADD CONSTRAINT skill_drafts_status_check CHECK (status IN ('open', 'adopted', 'dismissed'));
ALTER TABLE task.skills DROP CONSTRAINT skills_pilot,
  DROP COLUMN pilot_draft_id, DROP COLUMN pilot_started_at, DROP COLUMN pilot_revision;
