'use client';

import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { HAND_LABEL } from '../../_hub/labels';
import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import type { Action } from '../../_lib/use-action';
import { HubBorrow } from './HubBorrow';
import { HubCopies } from './HubCopies';
import { HubGrants } from './HubGrants';
import { HubNow } from './HubNow';
import { HubProcs } from './HubProcs';
import { HubScripts } from './HubScripts';
import { HubShares } from './HubShares';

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
  const team = useTeam();
  const mine = team.mine(hub.ownerId);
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
            {!mine && `${team.ownerOf(hub.ownerId)} · `}
            {hub.online ? '연결됨' : '연결 안 됨'}
            {hub.lastSeenAt ? ` · 마지막 연결 ${ago(hub.lastSeenAt)}` : ''}
          </small>
        </div>
        {hub.paused && <span className="pill strong">멈춤</span>}
        {mine && (
          <button type="button" className="ghost small" disabled={busy} onClick={pause}>
            {hub.paused ? '다시 켜기' : '멈추기'}
          </button>
        )}
      </header>

      <h3>지금</h3>
      <HubNow hub={hub} />
      {mine ? (
        <>
          <HubProcs hub={hub} action={action} reload={reload} />
          <HubGrants hub={hub} action={action} reload={reload} />
          <HubShares hub={hub} action={action} reload={reload} />
          <HubCopies hub={hub} action={action} />
        </>
      ) : (
        <>
          <HubBorrow hub={hub} action={action} reload={reload} />
          <p className="note">
            {team.ownerOf(hub.ownerId)}의 컴퓨터예요. 권한 · 이름 · 멈춤은{' '}
            {team.ownerOf(hub.ownerId)} 님만 바꿔요
          </p>
        </>
      )}

      <details className="hub-more">
        <summary>{mine || team.admin ? '최근 일' : '내가 시킨 일'}</summary>
        <HubScripts hubId={hub.id} action={action} readOnly={!mine} />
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
        {!mine ? null : naming === null ? (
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
