'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { CADENCE, FORMAT } from './labels';
import type { Subscription, SubscriptionList } from './types';

type Cadence = 'daily' | 'weekly';
type Format = Subscription['format'];

// 이 검색을 메일로 구독하기 (docs/검색.md 13d). 회차마다 질문을 다시 찾아 지난 회차 뒤의 새 자료만 보낸다.
// 사람마다 구독 수는 관리자가 정한다 (기본 1개): 차면 409 subscription_exists → 지금 구독을 이것으로 바꿀지 묻는다
export function SubscribeBox({ q }: { q: string }) {
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [format, setFormat] = useState<Format>('newsletter');
  const [done, setDone] = useState(false);
  const [full, setFull] = useState<Subscription[] | null>(null);
  const action = useAction();

  async function subscribe(replace: string | null) {
    const reply = await action.run('subscribe', () =>
      api<Subscription>('POST', '/api/subscriptions', {
        q,
        cadence,
        format,
        ...(replace ? { replace } : {}),
      }),
    );
    if (reply?.ok) {
      setDone(true);
      setFull(null);
    } else if (reply && !reply.ok && reply.error.reason === 'subscription_exists') {
      const mine = await api<SubscriptionList>('GET', '/api/subscriptions');
      if (mine.ok) setFull(mine.data.subscriptions.filter((s) => s.status === 'active'));
    }
  }

  if (done)
    return (
      <p className="search-letter note" role="status">
        구독했어요. {CADENCE[cadence]} 새 자료가 있을 때만 메일이 가요.{' '}
        <a href="/search/me">내 정보</a>에서 바꾸거나 그만둘 수 있어요
      </p>
    );
  return (
    <section className="search-letter" aria-label="메일로 구독">
      <h2>이 검색을 메일로 받기</h2>
      <p className="note">새 카드가 모였을 때만 보내요</p>
      <div className="search-letter-row">
        <fieldset className="chips" aria-label="받는 때">
          {(['daily', 'weekly'] as const).map((c) => (
            <button
              key={c}
              className="chip"
              type="button"
              aria-pressed={cadence === c}
              onClick={() => setCadence(c)}
            >
              {CADENCE[c]}
            </button>
          ))}
        </fieldset>
        <fieldset className="chips" aria-label="받는 모양">
          {(Object.keys(FORMAT) as Format[]).map((f) => (
            <button
              key={f}
              className="chip"
              type="button"
              aria-pressed={format === f}
              onClick={() => setFormat(f)}
            >
              {FORMAT[f]}
            </button>
          ))}
        </fieldset>
        <button
          className="cta"
          type="button"
          disabled={action.busy !== null}
          onClick={() => subscribe(null)}
        >
          구독
        </button>
      </div>
      {action.problem && <p className="error">{action.problem}</p>}
      {full && full.length > 0 && (
        <div className="search-letter-swap">
          <p>지금 받는 구독을 그만두고 이 검색으로 바꿀까요?</p>
          <ul className="list">
            {full.map((s) => (
              <li key={s.id} className="item">
                <div className="item-main">
                  <b>{s.q}</b>
                  <small>
                    {CADENCE[s.cadence]} · {FORMAT[s.format]}
                  </small>
                </div>
                <button
                  className="ghost"
                  type="button"
                  disabled={action.busy !== null}
                  onClick={() => subscribe(s.id)}
                >
                  이것 대신 받기
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
