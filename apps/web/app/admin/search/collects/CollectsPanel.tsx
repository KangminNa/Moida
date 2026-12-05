'use client';

import { useEvery } from '../../../_lib/use-every';
import { useCollects } from '../../../_search/live';
import type { Collect } from '../../../_search/types';
import { share, when } from '../../../_task/labels';

const STATUS: Record<Collect['status'], string> = {
  collecting: '모으는 중',
  done: '끝남',
  failed: '실패 (1시간 넘음)',
};
const WHY: Record<Collect['why'], string> = { request: '요청', daily: '매일' };

/** 모으는 중인 일이 있을 때 다시 읽는 간격 (검색 모듈은 아직 변경 신호를 내지 않는다) */
const REREAD_MS = 10_000;

// 최근 수집: 매일(새벽 4~6시, 하루 한도의 80%까지) · 요청(자료가 모자란 검색). 한 수집에 카드 30장까지
export function CollectsPanel() {
  const collects = useCollects();
  const items = collects.data?.items;
  const today = collects.data?.today;
  useEvery(REREAD_MS, collects.reload, items?.some((c) => c.status === 'collecting') ?? false);
  return (
    <section className="panel" aria-labelledby="collects-list">
      <div className="sec-title flat">
        <h2 id="collects-list">최근 수집</h2>
      </div>
      {today && (
        <p className="note">
          오늘 매일 {today.daily} · 요청 {today.request} ·{' '}
          {share(today.daily + today.request, today.limit)} (하루 {today.limit}개, 바꾸기는 검색 ›
          가입)
        </p>
      )}
      {collects.error && <p className="error">{collects.error}</p>}
      {items === undefined ? (
        !collects.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">아직 수집 없음</p>
      ) : (
        <ul className="list" aria-label="수집 목록">
          {items.map((c) => (
            <li key={c.id} className="item">
              <div className="item-main">
                <b>{c.q}</b>
                <small>
                  {WHY[c.why]} · {STATUS[c.status]} · 카드 {c.cards}장 · {when(c.createdAt)}
                  {c.note && ` · ${c.note}`}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
