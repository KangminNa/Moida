'use client';

import { useRouter } from 'next/navigation';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { CADENCE, FORMAT } from './labels';
import type { Subscription, SubscriptionList } from './types';

type Cadence = 'daily' | 'weekly';
type Format = Subscription['format'];

const COLLECT = {
  collecting: '자료를 모으는 중',
  done: '모으기 끝남',
  failed: '모으지 못함',
} as const;

// 내 구독 · 요청한 글 (docs/검색.md 13d · 13e). 때 · 모양 바꾸기(본 version과 함께), 그만 받기.
// 바깥 화면에는 변경 신호가 없어 바꾼 뒤 화면을 다시 그린다 (router.refresh)
export function SubscriptionsPanel({ list }: { list: SubscriptionList }) {
  const router = useRouter();
  const action = useAction();
  const active = list.subscriptions.filter((s) => s.status === 'active');
  const waiting = list.requests.filter((s) => s.status === 'active');

  async function change(s: Subscription, cadence: Cadence, format: Format) {
    const reply = await action.run(s.id, () =>
      api<Subscription>('PATCH', `/api/subscriptions/${s.id}`, {
        cadence,
        format,
        version: s.version,
      }),
    );
    if (reply) router.refresh();
  }

  async function stop(s: Subscription) {
    if (!window.confirm(`"${s.q}" 구독을 그만둬요. 다시 받으려면 검색에서 새로 구독해요`)) return;
    const reply = await action.run(s.id, () => api<null>('DELETE', `/api/subscriptions/${s.id}`));
    if (reply?.ok) router.refresh();
  }

  return (
    <section className="panel-card member-card" aria-labelledby="subs-title">
      <h2 id="subs-title">구독 메일</h2>
      <p className="note">
        {active.length}개 받는 중 · {list.limits.subscriptionsMax}개까지. 새 자료가 있을 때만 메일이
        가요
      </p>
      {action.problem && <p className="error">{action.problem}</p>}
      {active.length === 0 ? (
        <p className="rows-empty">구독 없음. 검색 결과 아래에서 구독해요</p>
      ) : (
        <ul className="list" aria-label="구독 목록">
          {active.map((s) => (
            <li key={s.id} className="item">
              <div className="item-main">
                <b>{s.q}</b>
                <div className="search-letter-row">
                  <select
                    className="input"
                    value={s.cadence}
                    disabled={action.busy !== null}
                    onChange={(e) => change(s, e.target.value as Cadence, s.format)}
                    aria-label="받는 때"
                  >
                    <option value="weekly">{CADENCE.weekly}</option>
                    <option value="daily">{CADENCE.daily}</option>
                  </select>
                  <select
                    className="input"
                    value={s.format}
                    disabled={action.busy !== null}
                    onChange={(e) => change(s, s.cadence as Cadence, e.target.value as Format)}
                    aria-label="받는 모양"
                  >
                    {(Object.keys(FORMAT) as Format[]).map((f) => (
                      <option key={f} value={f}>
                        {FORMAT[f]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                className="ghost"
                type="button"
                disabled={action.busy !== null}
                onClick={() => stop(s)}
              >
                그만 받기
              </button>
            </li>
          ))}
        </ul>
      )}
      <h2>요청한 글</h2>
      <p className="note">
        {waiting.length}개 기다리는 중 · {list.limits.requestsOpen}개까지
      </p>
      {waiting.length === 0 ? (
        <p className="rows-empty">기다리는 요청 없음</p>
      ) : (
        <ul className="list" aria-label="요청한 글 목록">
          {waiting.map((s) => (
            <li key={s.id} className="item">
              <div className="item-main">
                <b>{s.q}</b>
                <small>
                  {s.collect
                    ? `${COLLECT[s.collect.status]} · 자료 ${s.collect.cards}개`
                    : '메일을 준비하는 중'}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
