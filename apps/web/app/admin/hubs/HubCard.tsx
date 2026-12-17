'use client';

import { useState } from 'react';
import { HAND_LABEL, MODE_LABEL } from '../../_hub/labels';
import type { Hub, HubGrant } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import type { Action } from '../../_lib/use-action';
import { GrantForm } from './GrantForm';
import { HubScripts } from './HubScripts';

/** 컴퓨터 하나: 이름 · 연결 · 멈춤 · 권한 · 최근 스크립트 */
export function HubCard({
  hub,
  action,
  reload,
}: {
  hub: Hub;
  action: Action;
  reload: () => unknown;
}) {
  const [naming, setNaming] = useState<string | null>(null);
  const busy = action.busy?.startsWith(hub.id) === true;

  const rename = (name: string) =>
    action.run(`${hub.id}:name`, () => api('PATCH', `/api/hubs/${hub.id}`, { name }), {
      done: `이름: ${name}`,
      reload: () => {
        setNaming(null);
        return reload();
      },
    });

  const pause = () => {
    if (
      !hub.paused &&
      !window.confirm(`${hub.name}을 멈출까요? 하던 스크립트도 멈추고 Moda가 새로 맡기지 못해요`)
    )
      return;
    void action.run(
      `${hub.id}:pause`,
      () => api('POST', `/api/hubs/${hub.id}/pause`, { paused: !hub.paused }),
      { done: `${hub.name} ${hub.paused ? '다시 켬' : '멈춤'}`, reload },
    );
  };

  const grant = (body: { hand: HubGrant['hand']; target: string; mode: HubGrant['mode'] }) =>
    action.run(`${hub.id}:grant`, () => api('POST', `/api/hubs/${hub.id}/grants`, body), {
      done: `${HAND_LABEL[body.hand]} 권한을 줬어요`,
      reload,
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
    <article className="panel" style={{ border: 0, borderRadius: 0 }} aria-label={hub.name}>
      <div className="agent-top">
        <div className="item-main">
          {naming === null ? (
            <b>{hub.name}</b>
          ) : (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (naming.trim()) void rename(naming.trim());
              }}
            >
              <input
                className="input"
                aria-label="컴퓨터 이름"
                maxLength={80}
                value={naming}
                onChange={(e) => setNaming(e.target.value)}
              />
              <button type="submit" disabled={busy}>
                저장
              </button>
              <button type="button" className="ghost" onClick={() => setNaming(null)}>
                취소
              </button>
            </form>
          )}
          <small>
            {hub.os} · {hub.arch} · 앱 {hub.appVersion}
            {hub.lastSeenAt ? ` · 마지막 연결 ${ago(hub.lastSeenAt)}` : ''}
          </small>
        </div>
        <span className={hub.online ? 'pill on' : 'pill off'}>
          {hub.online ? '연결됨' : '연결 안 됨'}
        </span>
        {hub.paused && <span className="pill strong">멈춤</span>}
        <span
          className={hub.l2Ready ? 'pill' : 'pill off'}
          title="그 컴퓨터의 빠른 모델: 없으면 정해 준 단계만 해요"
        >
          {hub.l2Ready ? `빠른 모델 ${hub.l2Model ?? ''}`.trim() : '빠른 모델 없음'}
        </span>
      </div>
      <p className="note">
        손: {hub.hands.length ? hub.hands.map((h) => HAND_LABEL[h]).join(' · ') : '아직 없음'}
      </p>
      <div className="row">
        <button type="button" className="ghost" disabled={busy} onClick={pause}>
          {hub.paused ? '다시 켜기' : '멈추기'}
        </button>
        {naming === null && (
          <button type="button" className="ghost" onClick={() => setNaming(hub.name)}>
            이름 바꾸기
          </button>
        )}
      </div>

      <h4>권한</h4>
      {hub.grants.length === 0 ? (
        <p className="note rows-empty">준 권한 없음 · Moda는 이 컴퓨터에서 아무것도 못 해요</p>
      ) : (
        <ul className="list" aria-label={`${hub.name} 권한`}>
          {hub.grants.map((g) => (
            <li key={g.id} className="row">
              <span>{grantLabel(g)}</span>
              {g.localOff && (
                <span className="pill off" title="그 컴퓨터에서 껐어요">
                  컴퓨터에서 끔
                </span>
              )}
              {g.localOff && (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => void restore(g)}
                >
                  다시 켜기
                </button>
              )}
              <button type="button" className="ghost" disabled={busy} onClick={() => revoke(g)}>
                거두기
              </button>
            </li>
          ))}
        </ul>
      )}
      <GrantForm id={hub.id} busy={busy} onSubmit={(body) => void grant(body)} />

      <h4>최근 스크립트</h4>
      <HubScripts hubId={hub.id} action={action} />
    </article>
  );
}

/** "브라우저 github.com · 조작" */
function grantLabel(g: HubGrant): string {
  return `${HAND_LABEL[g.hand]} ${g.target || '전체'} · ${MODE_LABEL[g.mode]}`;
}
