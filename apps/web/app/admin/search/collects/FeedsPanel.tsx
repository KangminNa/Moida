'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { ago } from '../../../_lib/time-ago';
import { useAction } from '../../../_lib/use-action';
import { useFeeds, useTopics } from '../../../_search/live';
import type { Feed, FeedRun } from '../../../_search/types';
import { type FeedDraft, FeedForm } from './FeedForm';

const CONFLICT = '이미 바뀐 API예요. 최신 내용을 다시 읽었어요';

// API 수집 (docs/검색.md 13f): 켠 주제 칸의 공공데이터 API를 매일 03시에 불러 카드로 넣는다 (AI 없음).
// 04시 리서처 에이전트의 매일 수집보다 먼저 돈다. 수집 한도를 쓰지 않는다
export function FeedsPanel() {
  const feeds = useFeeds();
  const topics = useTopics();
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const [lastRun, setLastRun] = useState<FeedRun | null>(null);
  const items = feeds.data?.items;
  const active = (topics.data?.items ?? []).filter((t) => t.status === 'active');

  function add(draft: FeedDraft) {
    void action.run(
      'add',
      () =>
        api('POST', '/api/search/feeds', {
          ...draft,
          key: draft.key || undefined,
          requestId: crypto.randomUUID(),
        }),
      { done: `${draft.name} 더함`, reload: feeds.reload },
    );
    setAdding(false);
  }

  async function run(f: Feed) {
    const reply = await action.run(
      `run:${f.id}`,
      () => api<FeedRun>('POST', `/api/search/feeds/${f.id}/run`, {}),
      { done: `${f.name} 돌려 봄`, reload: feeds.reload },
    );
    if (reply?.ok) setLastRun(reply.data);
  }

  function toggle(f: Feed) {
    const status = f.status === 'active' ? 'paused' : 'active';
    void action.run(
      f.id,
      () => api('PATCH', `/api/search/feeds/${f.id}`, { status, version: f.version }),
      {
        done: `${f.name} ${status === 'active' ? '켬' : '멈춤'}`,
        reload: feeds.reload,
        conflict: CONFLICT,
      },
    );
  }

  return (
    <section className="panel" aria-labelledby="feeds-list">
      <div className="sec-title flat">
        <h2 id="feeds-list">API 수집</h2>
        <button className="ghost" type="button" onClick={() => setAdding(!adding)}>
          {adding ? '닫기' : 'API 더하기'}
        </button>
      </div>
      {(feeds.error ?? action.problem) && <p className="error">{feeds.error ?? action.problem}</p>}
      {adding &&
        (active.length === 0 ? (
          <p className="note">먼저 주제 칸을 켜 주세요</p>
        ) : (
          <FeedForm topics={active} busy={action.busy === 'add'} onSubmit={add} />
        ))}
      {lastRun && (
        <p className="note" role="status">
          {lastRun.feed.name}: 새 카드 {lastRun.saved}장 · 같은 내용 {lastRun.duplicate} · 못 넣음{' '}
          {lastRun.skipped}
          {lastRun.error && ` · ${lastRun.error}`}
        </p>
      )}
      {items === undefined ? (
        !feeds.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">
          아직 API 없음. 주제 칸마다 공공데이터 API를 붙이면 매일 03시에 카드를 모아요
        </p>
      ) : (
        <ul className="list" aria-label="API 수집 목록">
          {items.map((f) => (
            <li key={f.id} className="item">
              <div className="item-main">
                <b>{f.name}</b>
                <small>
                  {f.category} · {f.region === '' ? '전국' : f.region} ·{' '}
                  {f.status === 'active' ? '매일 03시' : '멈춤'}
                  {f.hasKey ? ' · 키 있음' : ''}
                  {f.lastRunAt
                    ? ` · ${ago(f.lastRunAt)} 새 카드 ${f.lastCards}장`
                    : ' · 아직 안 돎'}
                </small>
                {f.lastError && <small className="error">{f.lastError}</small>}
              </div>
              <button
                className="ghost"
                type="button"
                disabled={action.busy !== null}
                onClick={() => void run(f)}
              >
                지금 돌려 보기
              </button>
              <button
                className="ghost"
                type="button"
                disabled={action.busy !== null}
                onClick={() => toggle(f)}
              >
                {f.status === 'active' ? '멈추기' : '켜기'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
