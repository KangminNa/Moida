'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useCards } from '../../../_search/live';
import type { Card, CardReceipt } from '../../../_search/types';
import { when } from '../../../_task/labels';
import { CARD_KINDS, type CardDraft, CardForm } from './CardForm';

const CONFLICT = '이미 바뀐 카드예요. 최신 내용을 다시 읽었어요';
const RECEIPT: Record<CardReceipt['status'], string> = {
  saved: '카드 넣음',
  duplicate: '같은 카드가 이미 있어요',
  replaced: '새 카드로 바꿈',
};

const BY: Record<Card['createdBy'], string> = {
  owner: '직접 넣음',
  ai: 'AI가 넣음',
  collector: '수집기가 넣음',
};

// 카드 목록 · 넣기 · 공개 여부. 최근 것부터 50장, 찾기는 grep 칸의 부분 일치.
// AI가 넣은 카드는 비공개로 쌓이고 공개는 여기서 정한다
export function CardsPanel() {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const cards = useCards(q);
  const action = useAction();
  const items = cards.data?.items;

  function add(card: CardDraft) {
    void action.run(
      'add',
      () => api<CardReceipt>('POST', '/api/cards', { ...card, requestId: crypto.randomUUID() }),
      { done: (r) => RECEIPT[r.status], reload: cards.reload },
    );
  }

  function toggle(card: Card) {
    const visibility = card.visibility === 'public' ? 'private' : 'public';
    if (visibility === 'public' && !window.confirm('이 카드를 방문자 검색에 보일까요?')) return;
    void action.run(
      card.id,
      () => api('POST', `/api/cards/${card.id}/visibility`, { visibility, version: card.version }),
      {
        done: visibility === 'public' ? '공개함' : '비공개로 바꿈',
        reload: cards.reload,
        conflict: CONFLICT,
      },
    );
  }

  const kindName = (key: string) => CARD_KINDS.find((k) => k.key === key)?.name ?? '결과물';

  return (
    <>
      <p className="note">
        검색이 고르는 자료예요. 내용은 고치지 않고, 바뀐 내용은 새 카드로 넣어요.
      </p>
      {(cards.error ?? action.problem) && <p className="error">{cards.error ?? action.problem}</p>}
      <section className="panel" aria-labelledby="cards-new">
        <div className="sec-title flat">
          <h2 id="cards-new">카드 넣기</h2>
        </div>
        <CardForm busy={action.busy !== null} onSubmit={add} />
      </section>
      <section className="panel" aria-labelledby="cards-list">
        <div className="sec-title flat">
          <h2 id="cards-list">카드</h2>
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(typed.trim());
          }}
        >
          <input
            aria-label="카드 찾기"
            maxLength={100}
            placeholder="제목 · 한 줄 · 카테고리에서 찾기"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <button type="submit" className="ghost">
            찾기
          </button>
        </form>
        {items === undefined ? (
          !cards.error && <p className="label-mono loading">불러오는 중…</p>
        ) : items.length === 0 ? (
          <p className="rows-empty">{q ? '맞는 카드 없음' : '아직 카드 없음'}</p>
        ) : (
          <ul className="list" aria-label="카드 목록">
            {items.map((card) => (
              <li key={card.id} className="item">
                <div className="item-main">
                  <b>
                    {card.title}{' '}
                    <small>
                      · {kindName(card.kind)} · {card.category}
                    </small>
                  </b>
                  <small>{card.line}</small>
                  <small>
                    {card.visibility === 'public' ? '공개' : '비공개'} · {BY[card.createdBy]}
                    {card.region ? ` · 지역 ${card.region}` : ''}
                    {card.startsOn ? ` · ${card.startsOn} ~ ${card.endsOn ?? ''}` : ''}
                    {card.replacedBy ? ' · 새 카드로 바뀜' : ''} · {when(card.createdAt)}
                  </small>
                </div>
                <a className="ghost" href={card.url} target="_blank" rel="noopener noreferrer">
                  {card.sourceName}
                </a>
                {!card.replacedBy && (
                  <button
                    type="button"
                    className="ghost"
                    disabled={action.busy !== null}
                    onClick={() => toggle(card)}
                  >
                    {card.visibility === 'public' ? '비공개로' : '공개'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {cards.data?.next && <p className="note">최근 50장만 보여요. 찾기로 좁혀 주세요.</p>}
      </section>
    </>
  );
}
