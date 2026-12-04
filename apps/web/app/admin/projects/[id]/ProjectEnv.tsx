import type { Project } from '../../../_task/types';

/** 지도 · 스택 · 명령을 마지막으로 정한 쪽 */
const MAP_BY_LABELS: Record<string, string> = { owner: '내가 고침', agent: '에이전트' };

// 프로젝트의 환경 (docs/운영.md 13.2 P2): 저장소의 선언에서 읽은 스택 · 명령 · 필요한 호스트와 지도를 정한 쪽.
// 허용 목록에 없는 호스트는 여기서 열지 못한다: 배포할 때 egress/allow.txt에 더한다
export function ProjectEnv({ project }: { project: Project }) {
  const commands = Object.entries(project.commands);
  const blocked = new Set(project.hostsBlocked);
  return (
    <section className="panel stack" aria-label="환경">
      <h2>환경</h2>
      <dl className="stack">
        <div className="row">
          <dt className="label-mono">지도</dt>
          <dd>
            {project.map === ''
              ? '아직 없음'
              : `${project.map.length.toLocaleString()}자 · ${project.mapBy ? MAP_BY_LABELS[project.mapBy] : '정한 쪽 모름'}`}
          </dd>
        </div>
        <div className="row">
          <dt className="label-mono">스택</dt>
          <dd>{project.stack.length === 0 ? '아직 없음' : project.stack.join(' · ')}</dd>
        </div>
        <div className="row">
          <dt className="label-mono">명령</dt>
          <dd>
            {commands.length === 0
              ? '아직 없음'
              : commands.map(([name, line]) => (
                  <div key={name}>
                    {name}: <code>{line}</code>
                  </div>
                ))}
          </dd>
        </div>
        <div className="row">
          <dt className="label-mono">필요한 호스트</dt>
          <dd>
            {project.hosts.length === 0
              ? '아직 없음'
              : project.hosts.map((host) => (
                  <div key={host}>
                    <code>{host}</code> {blocked.has(host) ? '허용 목록에 없음' : ''}
                  </div>
                ))}
          </dd>
        </div>
      </dl>
      {project.hostsBlocked.length > 0 && (
        <p className="note">
          허용 목록에 없는 호스트는 작업 칸에서 닿지 않아요. 배포할 때 egress/allow.txt에 더해요
        </p>
      )}
      <p className="note">
        저장소의 선언 파일에서 읽은 값이에요. 비어 있는 칸만 채우고, 손으로 고친 값은 덮지 않아요
      </p>
    </section>
  );
}
