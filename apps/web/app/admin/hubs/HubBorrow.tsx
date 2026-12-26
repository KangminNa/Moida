'use client';

import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { grantLabel, MODE_LABEL } from '../../_hub/labels';
import { TERM_LABEL, untilLabel } from '../../_hub/share';
import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import type { Action } from '../../_lib/use-action';
import { ShareForm, type ShareWish } from './ShareForm';

/** 남의 컴퓨터에서 내가 받은 허락과 요청 (O5b): 허락받은 만큼 내 Moda가 쓴다 */
export function HubBorrow({
  hub,
  action,
  reload,
  open = false,
}: {
  hub: Pick<Hub, 'id' | 'ownerId' | 'grants' | 'shares' | 'asks'>;
  action: Action;
  reload: () => unknown;
  /** 요청하는 칸을 펴 둔다 (보낸 요청이 없을 때) */
  open?: boolean;
}) {
  const team = useTeam();
  const [asking, setAsking] = useState(open && hub.asks.length === 0);
  const busy = action.busy?.startsWith(hub.id) === true;
  const owner = team.ownerOf(hub.ownerId);

  const ask = (w: ShareWish) =>
    action.run(
      `${hub.id}:ask`,
      () =>
        api('POST', `/api/hubs/${hub.id}/share-requests`, {
          hand: w.hand,
          target: w.target,
          mode: w.mode,
          term: w.term,
          reason: w.reason,
        }),
      {
        done: `${owner} 님에게 요청했어요`,
        reload: () => {
          setAsking(false);
          return reload();
        },
      },
    );

  return (
    <>
      <div className="row hub-head">
        <h3>내가 받은 허락</h3>
        <button
          type="button"
          className={asking ? 'ghost small' : 'cta small'}
          onClick={() => setAsking(!asking)}
        >
          {asking ? '닫기' : '요청하기'}
        </button>
      </div>
      {asking && (
        <ShareForm
          hub={hub}
          label={`${owner} 님에게 요청`}
          withReason
          busy={busy}
          onSubmit={(w) => void ask(w)}
        />
      )}
      {hub.shares.length + hub.asks.length > 0 ? (
        <ul className="list hub-grants" aria-label="받은 허락">
          {hub.shares.map((s) => (
            <li key={s.id} className="row">
              <span className="item-main">{grantLabel(s)}</span>
              <span className={s.mode === 'write' ? 'pill on' : 'pill'}>{MODE_LABEL[s.mode]}</span>
              <span className="pill">{untilLabel(s.until)}</span>
            </li>
          ))}
          {hub.asks.map((a) => (
            <li key={a.id} className="row">
              <span className="item-main">{grantLabel(a)}</span>
              <span className="pill">{MODE_LABEL[a.mode]}</span>
              <span className="pill">{TERM_LABEL[a.term]}</span>
              <span className="pill off">답을 기다려요</span>
            </li>
          ))}
        </ul>
      ) : (
        !asking && (
          <p className="note rows-empty">
            받은 허락 없음 · {owner} 님이 허락하면 내 Moda가 그만큼만 써요
          </p>
        )
      )}
    </>
  );
}
