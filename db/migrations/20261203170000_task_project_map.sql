-- migrate:up

-- 프로젝트 지도 · 환경 (docs/운영.md 13.2 · D22 · D24, P2).
-- map_by: 지도 · 스택 · 명령을 마지막으로 정한 쪽 (owner: 관리자가 손으로, agent: 에이전트가 project_map_save로, NULL: 아직 아무도).
--   owner면 에이전트의 저장은 덮지 않고 설정 바꾸기 제안(task.setting.change, 설정 project)으로 올라간다 (원칙 3)
-- hosts: 저장소의 선언에서 읽은, 준비 · 빌드에 필요한 패키지 저장소 호스트
-- hosts_blocked: 그중 칸의 나가는 허용 목록에 없던 것 (러너가 본 대로. 허용 목록은 배포 파일 egress/allow.txt)
ALTER TABLE task.projects
  ADD COLUMN map_by text CHECK (map_by IN ('owner', 'agent')),
  ADD COLUMN hosts text[] NOT NULL DEFAULT '{}' CHECK (cardinality(hosts) <= 20),
  ADD COLUMN hosts_blocked text[] NOT NULL DEFAULT '{}' CHECK (cardinality(hosts_blocked) <= 20);

-- migrate:down
ALTER TABLE task.projects
  DROP COLUMN hosts_blocked,
  DROP COLUMN hosts,
  DROP COLUMN map_by;
