'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import type { Unsubscribe } from './types';

// 해지 링크로 연 화면: 무엇의 구독인지 보이고, 누르면 그만둔다 (늘 204라 두 번 눌러도 같다)
export function UnsubscribePanel({ t, found }: { t: string; found: Unsubscribe }) {
  const [stopped, setStopped] = useState(found.status !== 'active');
  const action = useAction();

  async function stop() {
    const reply = await action.run('unsubscribe', () =>
      api<null>('POST', `/api/subscriptions/unsubscribe?t=${encodeURIComponent(t)}`),
    );
    if (reply?.ok) setStopped(true);
  }

  return (
    <section className="panel-card member-card" aria-label="구독 그만두기">
      <h1>구독 메일</h1>
      <p>
        <b>{found.q}</b>
      </p>
      {stopped ? (
        <p className="note" role="status">
          그만뒀어요. 이 검색의 메일은 더 가지 않아요
        </p>
      ) : (
        <button className="cta" type="button" disabled={action.busy !== null} onClick={stop}>
          구독 그만두기
        </button>
      )}
      {action.problem && <p className="error">{action.problem}</p>}
    </section>
  );
}
