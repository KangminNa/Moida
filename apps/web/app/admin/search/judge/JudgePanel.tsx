'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useGoldens, useJudgedKey, useJudgedKeys } from '../../../_search/live';
import type { Golden } from '../../../_search/types';
import { when } from '../../../_task/labels';
import { GoldenList } from './GoldenList';
import { JudgedCards } from './JudgedCards';

const CONFLICT = '이미 바뀐 골든 질문이에요. 최신 내용을 다시 읽었어요';

// 판정 화면: 지난 30일 질문 → 고른 질문의 위 카드에 판정 → 내 판정으로 골든 질문 만들기, 골든 질문 고르기 · 내리기
export function JudgePanel() {
  const keys = useJudgedKeys();
  const goldens = useGoldens();
  const [key, setKey] = useState('');
  const judged = useJudgedKey(key);
  const action = useAction();
  const items = keys.data?.items;
  const one = judged.data;

  function grade(cardId: string, value: 0 | 1 | 2) {
    void action.run(
      `grade:${cardId}`,
      () => api('POST', '/api/search/judgments', { key, cardId, grade: value }),
      { done: '판정함', reload: judged.reload },
    );
  }

  /** 내 판정으로: 꼭 맞음은 꼭 나올 카드, 안 맞음은 나오면 안 될 카드 */
  function toGolden() {
    if (!one) return;
    const must = one.cards.filter((c) => c.owner === 2).map((c) => c.id);
    const mustNot = one.cards.filter((c) => c.owner === 0).map((c) => c.id);
    void action.run(
      'golden',
      () =>
        api('POST', '/api/search/goldens', {
          requestId: crypto.randomUUID(),
          q: one.q,
          must,
          mustNot,
        }),
      { done: '골든 질문 더함', reload: goldens.reload },
    );
  }

  function setStatus(golden: Golden, status: 'active' | 'retired') {
    void action.run(
      golden.id,
      () => api('PATCH', `/api/search/goldens/${golden.id}`, { status, version: golden.version }),
      {
        done: status === 'active' ? '골랐어요' : '내렸어요',
        reload: goldens.reload,
        conflict: CONFLICT,
      },
    );
  }

  const problem = keys.error ?? judged.error ?? goldens.error ?? action.problem;
  const busy = action.busy !== null;
  const canGolden = one?.cards.some((c) => c.owner === 2) ?? false;

  return (
    <>
      <section className="panel" aria-labelledby="judge-keys">
        <div className="sec-title flat">
          <h2 id="judge-keys">질문</h2>
        </div>
        <p className="note">
          지난 30일 질문을 많이 물은 순서로 보여요. 같은 카드는 내 판정이 AI 판정보다 앞서요.
        </p>
        {problem && <p className="error">{problem}</p>}
        {items === undefined ? (
          !keys.error && <p className="label-mono loading">불러오는 중…</p>
        ) : items.length === 0 ? (
          <p className="rows-empty">아직 검색 없음</p>
        ) : (
          <ul className="list" aria-label="질문 목록">
            {items.map((k) => (
              <li key={k.key} className="item">
                <div className="item-main">
                  <b>{k.q}</b>
                  <small>
                    {k.searches}번 · 판정한 카드 {k.judged}장 · {when(k.lastAt)}
                  </small>
                </div>
                <button
                  type="button"
                  className={k.key === key ? 'primary' : 'ghost'}
                  aria-pressed={k.key === key}
                  onClick={() => setKey(k.key === key ? '' : k.key)}
                >
                  {k.key === key ? '닫기' : '판정'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {key && (
        <section className="panel" aria-labelledby="judge-cards">
          <div className="sec-title flat">
            <h2 id="judge-cards">{one?.q ?? '카드'}</h2>
            <button
              type="button"
              className="ghost"
              disabled={busy || !canGolden}
              onClick={toGolden}
            >
              골든 질문으로
            </button>
          </div>
          {one === null ? (
            !judged.error && <p className="label-mono loading">불러오는 중…</p>
          ) : (
            <JudgedCards judged={one} busy={busy} onGrade={grade} />
          )}
        </section>
      )}
      <section className="panel" aria-labelledby="judge-goldens">
        <div className="sec-title flat">
          <h2 id="judge-goldens">골든 질문</h2>
        </div>
        {goldens.data === null ? (
          !goldens.error && <p className="label-mono loading">불러오는 중…</p>
        ) : (
          <GoldenList goldens={goldens.data} busy={busy} onStatus={setStatus} />
        )}
      </section>
    </>
  );
}
