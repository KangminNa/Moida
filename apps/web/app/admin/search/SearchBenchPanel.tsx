'use client';

import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { SearchPlan } from '../../_search/types';

type Hit = SearchPlan['cards'][number];

/** 점수 근거 칸 → 화면 이름 (서버 SearchScore의 why) */
const WHY_NAMES: Record<string, string> = {
  title: '제목',
  line: '한 줄',
  facts: '사실',
  category: '카테고리',
  region: '지역',
  date: '날짜',
  fresh: '새로움',
};

// 시험대: 질문 → 읽은 결과(낱말 · 지역 · 기간 · 카테고리) → 모집단(해시 · 가중치 판 · 쓴 규칙) → 카드마다 점수와 근거.
// 누를 때만 서버에 묻는다. 검색 순간에 AI는 없다 (원칙 6)
export function SearchBenchPanel() {
  const action = useAction();
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState<SearchPlan | null>(null);

  function ask(question: string) {
    void action.run('plan', async () => {
      const reply = await api<SearchPlan>(
        'GET',
        `/api/search/plan?q=${encodeURIComponent(question)}`,
      );
      if (reply.ok) setPlan(reply.data);
      return reply;
    });
  }

  const hit = (card: Hit) => (
    <li key={card.id} className="item">
      <div className="item-main">
        <b>
          {card.title} <small>· {card.category}</small>
        </b>
        <small>{card.line}</small>
        <small>
          점수 {card.score.toFixed(2)} ·{' '}
          {card.why.length === 0 ? '근거 없음' : card.why.map((w) => WHY_NAMES[w] ?? w).join(' · ')}
        </small>
      </div>
      <a className="ghost" href={card.url} target="_blank" rel="noopener noreferrer">
        출처
      </a>
    </li>
  );

  const r = plan?.reading;
  return (
    <>
      <p className="note">
        질문을 넣으면 서버가 규칙과 가중치만으로 고른 결과를 보여 줘요. 비공개 카드도 보이고 검색
        기록은 남기지 않아요.
      </p>
      {action.problem && <p className="error">{action.problem}</p>}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) ask(q.trim());
        }}
      >
        <input
          aria-label="질문"
          maxLength={200}
          placeholder="예: 이번 주말 송파 축제"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="submit" disabled={action.busy !== null || !q.trim()}>
          찾기
        </button>
      </form>
      {plan && r && (
        <>
          <section className="panel" aria-labelledby="bench-reading">
            <div className="sec-title flat">
              <h2 id="bench-reading">읽은 질문</h2>
            </div>
            <ul className="list" aria-label="읽은 질문">
              <li className="item">
                <div className="item-main">
                  <b>낱말 {r.words.length === 0 ? '없음' : r.words.join(', ')}</b>
                  <small>
                    지역 {r.region ?? '없음'} · 기간 {r.from ? `${r.from} ~ ${r.to}` : '없음'} ·
                    카테고리 {r.categories.length === 0 ? '없음' : r.categories.join(', ')}
                    {plan.relatedCategories.length > 0 &&
                      ` · 관련 ${plan.relatedCategories.join(', ')}`}
                  </small>
                  <small>
                    모집단 {plan.population.size}장 · {plan.population.hash.slice(0, 12)} · 가중치
                    판 {plan.weightsSeq} · 쓴 규칙 {plan.ruleIds.length}개
                  </small>
                </div>
              </li>
            </ul>
          </section>
          <section className="panel" aria-labelledby="bench-cards">
            <div className="sec-title flat">
              <h2 id="bench-cards">고른 카드 {plan.cards.length}</h2>
            </div>
            {plan.cards.length === 0 ? (
              <p className="rows-empty">맞는 카드 없음</p>
            ) : (
              <ul className="list" aria-label="고른 카드">
                {plan.cards.map(hit)}
              </ul>
            )}
          </section>
          {plan.related.length > 0 && (
            <section className="panel" aria-labelledby="bench-related">
              <div className="sec-title flat">
                <h2 id="bench-related">관련 카드 {plan.related.length}</h2>
              </div>
              <ul className="list" aria-label="관련 카드">
                {plan.related.map(hit)}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
