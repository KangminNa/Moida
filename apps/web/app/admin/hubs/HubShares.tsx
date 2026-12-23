'use client';

import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { grantLabel, MODE_LABEL } from '../../_hub/labels';
import { TERM_LABEL, untilLabel, untilOf } from '../../_hub/share';
import type { Hub, HubAsk, HubShare } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import type { Action } from '../../_lib/use-action';
import { ShareForm, type ShareWish } from './ShareForm';

/** 내 컴퓨터를 다른 사람의 Moda가 쓰게 하기 (O5b, docs/팀.md 7장): 온 요청에 답하기 · 준 허락 · 거두기 · 먼저 허락하기 */
export function HubShares({
  hub,
  action,
  reload,
}: {
  hub: Hub;
  action: Action;
  reload: () => unknown;
}) {
  const team = useTeam();
  const [giving, setGiving] = useState(false);
  /** 줄여서 허락하는 중인 요청 */
  const [narrowing, setNarrowing] = useState<string | null>(null);
  const others = team.people.filter((p) => !p.left && !team.mine(p.ownerId));
  if (others.length === 0 && hub.shares.length === 0) return null;
  const busy = action.busy?.startsWith(hub.id) === true;

  const give = (w: ShareWish) =>
    action.run(
      `${hub.id}:share`,
      () =>
        api('POST', `/api/hubs/${hub.id}/shares`, {
          personId: w.person?.ownerId ?? null,
          hand: w.hand,
          target: w.target,
          mode: w.mode,
          until: untilOf(w.term),
        }),
      {
        done: `${w.person?.name ?? ''} 님에게 허락했어요`,
        reload: () => {
          setGiving(false);
          return reload();
        },
      },
    );
  const allow = (ask: HubAsk, w: Pick<ShareWish, 'target' | 'mode' | 'term'>) =>
    action.run(
      `${hub.id}:${ask.id}`,
      () =>
        api('POST', `/api/share-requests/${ask.id}/allow`, {
          target: w.target,
          mode: w.mode,
          until: untilOf(w.term),
        }),
      { done: `${ask.name ?? '다른 사람'} 님에게 허락했어요`, reload },
    );
  const deny = (ask: HubAsk) =>
    action.run(`${hub.id}:${ask.id}`, () => api('POST', `/api/share-requests/${ask.id}/deny`), {
      done: '요청을 거절했어요',
      reload,
    });
  const revoke = (s: HubShare) => {
    if (!window.confirm(`${s.name} 님의 ${grantLabel(s)} 허락을 거둘까요? 하던 일도 멈춰요`))
      return;
    void action.run(`${hub.id}:${s.id}`, () => api('POST', `/api/hub-shares/${s.id}/revoke`), {
      done: '허락을 거뒀어요',
      reload,
    });
  };

  return (
    <>
      <div className="row hub-head">
        <h3>다른 사람에게 허락</h3>
        {hub.grants.length > 0 && (
          <button type="button" className="ghost small" onClick={() => setGiving(!giving)}>
            {giving ? '닫기' : '허락하기'}
          </button>
        )}
      </div>
      {hub.asks.map((ask) => (
        <section key={ask.id} className="share-ask" aria-label={`${ask.name} 님의 요청`}>
          <b>{ask.name} 님이 쓰려고 해요</b>
          <p>{ask.reason}</p>
          <div className="row">
            <span className="item-main">{grantLabel(ask)}</span>
            <span className={ask.mode === 'write' ? 'pill on' : 'pill'}>
              {MODE_LABEL[ask.mode]}
            </span>
            <span className="pill">{TERM_LABEL[ask.term]}</span>
          </div>
          {narrowing === ask.id ? (
            <ShareForm
              hub={hub}
              label="이대로 허락"
              ask={ask}
              busy={busy}
              onSubmit={(w) => void allow(ask, w)}
            />
          ) : (
            <div className="row">
              <button
                type="button"
                className="cta small"
                disabled={busy}
                onClick={() => void allow(ask, ask)}
              >
                허락
              </button>
              <button
                type="button"
                className="ghost small"
                disabled={busy}
                onClick={() => setNarrowing(ask.id)}
              >
                줄여서 허락
              </button>
              <button
                type="button"
                className="ghost small"
                disabled={busy}
                onClick={() => void deny(ask)}
              >
                거절
              </button>
            </div>
          )}
        </section>
      ))}
      {giving && (
        <ShareForm
          hub={hub}
          label="허락하기"
          people={others}
          busy={busy}
          onSubmit={(w) => void give(w)}
        />
      )}
      {hub.shares.length > 0 ? (
        <ul className="list hub-grants" aria-label="준 허락">
          {hub.shares.map((s) => (
            <li key={s.id} className="row">
              <span className="item-main">
                {s.name} · {grantLabel(s)}
              </span>
              <span className={s.mode === 'write' ? 'pill on' : 'pill'}>{MODE_LABEL[s.mode]}</span>
              <span className="pill">{untilLabel(s.until)}</span>
              <button
                type="button"
                className="ghost small"
                disabled={busy}
                onClick={() => revoke(s)}
              >
                거두기
              </button>
            </li>
          ))}
        </ul>
      ) : (
        !giving &&
        hub.asks.length === 0 && (
          <p className="note rows-empty">
            {hub.grants.length > 0
              ? '준 허락 없음 · Moda에게 준 권한 안에서만 허락할 수 있어요'
              : '먼저 위에서 Moda에게 권한을 줘야 허락할 수 있어요'}
          </p>
        )
      )}
    </>
  );
}
