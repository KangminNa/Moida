'use client';

import { useState } from 'react';
import { grantLabel, HAND_LABEL, MODE_LABEL } from '../../_hub/labels';
import type { Hub, HubGrant } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import type { Action } from '../../_lib/use-action';
import { GrantForm } from './GrantForm';

/** 컴퓨터의 권한: 주기 · 거두기 · 다시 켜기 (컴퓨터 화면 HubDetail과 작업 화면의 컴퓨터 칸 권한 탭, L1) */
export function HubGrants({
  hub,
  action,
  reload,
}: {
  hub: Hub;
  action: Action;
  reload: () => unknown;
}) {
  const [granting, setGranting] = useState(false);
  const busy = action.busy?.startsWith(hub.id) === true;

  const grant = (body: { hand: HubGrant['hand']; target: string; mode: HubGrant['mode'] }) =>
    action.run(`${hub.id}:grant`, () => api('POST', `/api/hubs/${hub.id}/grants`, body), {
      done: `${HAND_LABEL[body.hand]} 권한을 줬어요`,
      reload: () => {
        setGranting(false);
        return reload();
      },
    });

  const revoke = (g: HubGrant) => {
    if (!window.confirm(`${grantLabel(g)} 권한을 거둘까요? 다시 쓰려면 새로 줘야 해요`)) return;
    void action.run(`${hub.id}:${g.id}`, () => api('POST', `/api/hub-grants/${g.id}/revoke`), {
      done: '권한을 거뒀어요',
      reload,
    });
  };

  const restore = (g: HubGrant) =>
    action.run(`${hub.id}:${g.id}`, () => api('POST', `/api/hub-grants/${g.id}/restore`), {
      done: '권한을 다시 켰어요',
      reload,
    });

  return (
    <>
      <div className="row hub-head">
        <h3>권한</h3>
        <button
          type="button"
          className={granting ? 'ghost small' : 'cta small'}
          onClick={() => setGranting(!granting)}
        >
          {granting ? '닫기' : '권한 주기'}
        </button>
      </div>
      {granting && <GrantForm id={hub.id} busy={busy} onSubmit={(body) => void grant(body)} />}
      {hub.grants.length === 0 ? (
        <p className="note rows-empty">준 권한 없음 · Moda는 이 컴퓨터에서 아무것도 못 해요</p>
      ) : (
        <ul className="list hub-grants" aria-label={`${hub.name} 권한`}>
          {hub.grants.map((g) => (
            <li key={g.id} className="row">
              <span className="item-main">{grantLabel(g)}</span>
              {g.localOff ? (
                <>
                  <span className="pill off" title="그 컴퓨터에서 껐어요">
                    컴퓨터에서 끔
                  </span>
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busy}
                    onClick={() => void restore(g)}
                  >
                    다시 켜기
                  </button>
                </>
              ) : (
                <span className={g.mode === 'write' ? 'pill on' : 'pill'}>
                  {MODE_LABEL[g.mode]}
                </span>
              )}
              <button
                type="button"
                className="ghost small"
                disabled={busy}
                onClick={() => revoke(g)}
              >
                거두기
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
