'use client';

import { useTeam } from '../../_account/team';
import { useHubs } from '../../_hub/live';
import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { ServiceRow } from './ServiceRow';
import './services.css';

type Site = Hub['sites'][number];

// 내 컴퓨터의 사이트 (docs/MCP.md 13장): 사람이 더한 주소 목록. 서버에는 이름과 주소만 있고 로그인은 그 컴퓨터의 Chrome에 있다.
// 더하기는 위의 찾기 칸(ServiceFinder)에서 한다
export function SitesPanel() {
  const team = useTeam();
  const hubs = useHubs();
  const action = useAction();
  const mine = (hubs.data?.hubs ?? []).filter((h) => team.mine(h.ownerId));
  const rows = mine.flatMap((hub) => hub.sites.map((site) => ({ hub, site })));
  const problem = action.problem ?? hubs.error;

  function remove(site: Site) {
    if (
      !window.confirm(`${site.name} 사이트를 목록에서 뺄까요? 배운 화면과 로그인은 그대로 남아요`)
    )
      return;
    void action.run(site.id, () => api('POST', `/api/hub-sites/${site.id}/remove`, {}), {
      done: `${site.name} 뺌`,
      reload: hubs.reload,
    });
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h2>사이트</h2>
          <p>내 컴퓨터의 Chrome에 로그인된 화면에서 Moda가 일하는 사이트</p>
        </div>
      </header>
      {problem && <p className="error">{problem}</p>}
      {hubs.data === null ? (
        !problem && <p className="label-mono loading">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <p className="rows-empty">사이트 없음</p>
      ) : (
        <ul className="list" aria-label="사이트">
          {rows.map(({ hub, site }) => (
            <ServiceRow
              key={site.id}
              title={site.name}
              lines={[
                [site.name !== site.site && site.site, mine.length > 1 && hub.name]
                  .filter(Boolean)
                  .join(' · '),
                site.reads.length > 0
                  ? `바로 읽기 ${site.reads.length}개(${site.reads.slice(0, 3).join(' · ')})`
                  : '바로 읽기 없음',
              ]}
            >
              {site.watchMinutes && <span className="svc-on">{site.watchMinutes}분마다 확인</span>}
              <button
                type="button"
                className="ghost"
                aria-label={`${site.name} 빼기`}
                disabled={action.busy !== null}
                onClick={() => remove(site)}
              >
                빼기
              </button>
            </ServiceRow>
          ))}
        </ul>
      )}
    </>
  );
}
