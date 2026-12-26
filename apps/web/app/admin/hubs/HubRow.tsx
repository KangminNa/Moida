'use client';

import Link from 'next/link';
import { useTeam } from '../../_account/team';
import { hubLine } from '../../_hub/labels';
import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import type { Action } from '../../_lib/use-action';
import { HUBS_HREF } from '../menu';

/** 목록의 컴퓨터 한 줄: 점(연결 · 일하는 중) · 이름 · 한 줄 상태, 일하는 중이면 그 일 멈추기 */
export function HubRow({
  hub,
  on,
  action,
  reload,
}: {
  hub: Hub;
  on: boolean;
  action: Action;
  reload: () => unknown;
}) {
  const team = useTeam();
  const owner = team.ownerOf(hub.ownerId);
  const working = hub.online && !hub.paused && hub.busy;
  const dot = working ? 'hub-dot work' : hub.online ? 'hub-dot on' : 'hub-dot';

  const stop = () => {
    const now = hub.now;
    if (!now || !window.confirm(`"${now.goal}"를 멈출까요? 하던 단계에서 멈추고 이어지지 않아요`))
      return;
    void action.run(`${hub.id}:stop`, () => api('POST', `/api/hub-scripts/${now.scriptId}/stop`), {
      done: '하던 일을 멈췄어요',
      reload,
    });
  };

  return (
    <div className={on ? 'hub-row on' : 'hub-row'}>
      <Link
        href={`${HUBS_HREF}?hub=${hub.id}`}
        scroll={false}
        className="hub-row-main"
        aria-current={on || undefined}
      >
        <span className={dot} aria-hidden />
        <span className="item-main">
          <b>{hub.name}</b>
          <small>
            {owner && `${owner} · `}
            {hubLine(hub)}
          </small>
        </span>
      </Link>
      {!owner && hub.asks.length > 0 && <span className="pill on">요청 {hub.asks.length}</span>}
      {working && hub.now && !owner && (
        <button
          type="button"
          className="ghost small"
          disabled={action.busy !== null}
          onClick={stop}
        >
          멈추기
        </button>
      )}
    </div>
  );
}
