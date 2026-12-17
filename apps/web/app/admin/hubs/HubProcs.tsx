'use client';

import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import type { Action } from '../../_lib/use-action';

/** 그 컴퓨터에서 오래 도는 명령 (H3b): 이름 · 명령 · 시작 · 끄기. 연결이 끊기면 목록은 마지막에 받은 것 */
export function HubProcs({
  hub,
  action,
  reload,
}: {
  hub: Hub;
  action: Action;
  reload: () => unknown;
}) {
  if (hub.procs.length === 0) return null;
  const stop = (procId: string, name: string) => {
    if (!window.confirm(`${name}을 끌까요?`)) return;
    void action.run(
      `${hub.id}:proc`,
      () => api('POST', `/api/hubs/${hub.id}/procs/${procId}/stop`),
      { done: `${name} 끄는 중`, reload },
    );
  };
  return (
    <>
      <h3>도는 명령</h3>
      <ul className="list hub-grants" aria-label={`${hub.name} 도는 명령`}>
        {hub.procs.map((p) => (
          <li key={p.id} className="row">
            <span className="item-main">
              {p.name}
              <small className="note">
                {' '}
                {p.command}
                {p.startedAt ? ` · ${ago(p.startedAt)} 시작` : ''}
              </small>
            </span>
            <button
              type="button"
              className="ghost small"
              disabled={!hub.online || action.busy !== null}
              title={hub.online ? undefined : '연결되면 끌 수 있어요'}
              onClick={() => stop(p.id, p.name)}
            >
              끄기
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
