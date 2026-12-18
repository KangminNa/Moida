'use client';

import { useState } from 'react';
import { grantLabel, HAND_LABEL, MODE_LABEL } from '../../_hub/labels';
import type { Hub, HubGrant } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import type { Action } from '../../_lib/use-action';
import { GrantForm } from './GrantForm';
import { HubNow } from './HubNow';
import { HubProcs } from './HubProcs';
import { HubScripts } from './HubScripts';

/** 고른 컴퓨터: 머리(이름 · 연결 · 멈추기) → 지금 → 도는 명령 → 권한 → 접어 둔 최근 일 · 정보 */
export function HubDetail({
  hub,
  action,
  reload,
}: {
  hub: Hub;
  action: Action;
  reload: () => unknown;
}) {
  const [granting, setGranting] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const busy = action.busy?.startsWith(hub.id) === true;

  const pause = () => {
    if (
      !hub.paused &&
      !window.confirm(`${hub.name}을 멈출까요? 하던 일도 멈추고 Moda가 새로 맡기지 못해요`)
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

  const rename = (name: string) =>
    action.run(`${hub.id}:name`, () => api('PATCH', `/api/hubs/${hub.id}`, { name }), {
      done: `이름: ${name}`,
      reload: () => {
        setNaming(null);
        return reload();
      },
    });

  return (
    <article className="panel hub-detail" aria-label={hub.name}>
      <header className="agent-top">
        <div className="item-main">
          <h2>{hub.name}</h2>
          <small>
            {hub.online ? '연결됨' : '연결 안 됨'}
            {hub.lastSeenAt ? ` · 마지막 연결 ${ago(hub.lastSeenAt)}` : ''}
          </small>
        </div>
        {hub.paused && <span className="pill strong">멈춤</span>}
        <button type="button" className="ghost small" disabled={busy} onClick={pause}>
          {hub.paused ? '다시 켜기' : '멈추기'}
        </button>
      </header>

      <h3>지금</h3>
      <HubNow hub={hub} />
      <HubProcs hub={hub} action={action} reload={reload} />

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

      <details className="hub-more">
        <summary>최근 일</summary>
        <HubScripts hubId={hub.id} action={action} />
      </details>
      <details className="hub-more">
        <summary>정보</summary>
        <p className="note">
          {hub.os} · {hub.arch} · 앱 {hub.appVersion} ·{' '}
          {hub.l2Ready
            ? hub.l2Model === 'server'
              ? '빠른 모델은 서버'
              : `빠른 모델 ${hub.l2Model ?? ''}`.trim()
            : '빠른 모델 없음 (정해 준 단계만)'}
          {' · 손 '}
          {hub.hands.length ? hub.hands.map((h) => HAND_LABEL[h]).join(' · ') : '아직 없음'}
        </p>
        {naming === null ? (
          <button type="button" className="ghost small" onClick={() => setNaming(hub.name)}>
            이름 바꾸기
          </button>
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
      </details>
    </article>
  );
}
