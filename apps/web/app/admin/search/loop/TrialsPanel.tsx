'use client';

import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useTrials } from '../../../_search/live';
import type { Trial } from '../../../_search/types';
import { when } from '../../../_task/labels';

const CONFLICT = '이미 바뀐 견주기예요. 최신 내용을 다시 읽었어요';
const STATUS: Record<Trial['status'], string> = {
  comparing: '견주는 중',
  piloting: '시범 중',
  won: '통과',
  lost: '떨어짐',
  adopted: '반영함',
  dropped: '버림',
};
const VERDICT = { won: '이김', lost: '짐', thin: '검색이 적어 판단 없음' } as const;
const OPEN: readonly Trial['status'][] = ['comparing', 'piloting', 'won'];

/** 0~1 값을 백분율 한 자리로 (없으면 –) */
function percent(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${Math.round(value * 1000) / 10}%`;
}

/** 바꾸는 것 한 줄: 더할 규칙 · 내릴 규칙 · 가중치 */
function changeText(t: Trial): string {
  const parts = [
    ...t.addRules.map((r) => `+ ${r.term}`),
    ...t.retireRules.map((r) => `− ${r.term}`),
  ];
  if (t.weights) parts.push(`가중치 ${Object.keys(t.weights).join(', ')}`);
  return parts.join(' · ');
}

/** 견주기 결과 한 줄 */
function compareText(t: Trial): string | null {
  const c = t.compare;
  if (!c) return null;
  const worse = c.worse.length > 0 ? ` · 나빠진 질문 ${c.worse.length}개` : '';
  return `nDCG ${percent(c.now.ndcg)} → ${percent(c.new.ndcg)} · 골든 ${percent(c.now.recall)} → ${percent(c.new.recall)}${worse}`;
}

/** 시범 결과 한 줄 */
function pilotText(t: Trial): string | null {
  const p = t.pilot;
  if (!p?.now || !p.pilot) return p ? `시범 시작 ${when(p.startedAt)}` : null;
  const verdict = p.verdict ? ` · ${VERDICT[p.verdict]}` : '';
  return `지금 ${p.now.searches}번 (빈 ${p.now.empty} · 누름 ${p.now.clicked}) · 시범 ${p.pilot.searches}번 (빈 ${p.pilot.empty} · 누름 ${p.pilot.clicked})${verdict}`;
}

// 견주기 목록: AI · 관리자가 제안한 규칙 · 가중치 바꾸기. 서버가 판정 · 골든 질문으로 지금 규칙과 견주고,
// 통과하면 시범(질문의 20%, 쪽마다 30번 또는 14일). 통과한 것만 반영할 수 있다
export function TrialsPanel() {
  const trials = useTrials();
  const action = useAction();
  const items = trials.data?.items;

  function decide(t: Trial, what: 'adopt' | 'drop') {
    if (what === 'drop' && !window.confirm('이 견주기를 버려요. 규칙 · 가중치는 그대로예요'))
      return;
    void action.run(
      `${what}:${t.id}`,
      () => api('POST', `/api/search/trials/${t.id}/${what}`, { version: t.version }),
      { done: what === 'adopt' ? '반영함' : '버림', reload: trials.reload, conflict: CONFLICT },
    );
  }

  return (
    <section className="panel" aria-labelledby="trials-list">
      <div className="sec-title flat">
        <h2 id="trials-list">견주기</h2>
      </div>
      <p className="note">
        반영하면 더할 규칙은 바로 쓰이고, 내릴 규칙은 그만 쓰고, 가중치는 새 판이 돼요. 열린
        견주기는 한 번에 하나예요.
      </p>
      {(trials.error ?? action.problem) && (
        <p className="error">{trials.error ?? action.problem}</p>
      )}
      {items === undefined ? (
        !trials.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">아직 견주기 없음</p>
      ) : (
        <ul className="list" aria-label="견주기 목록">
          {items.map((t) => (
            <li key={t.id} className="item">
              <div className="item-main">
                <b>
                  {changeText(t) || '바꾸는 것 없음'}{' '}
                  <small>
                    · {STATUS[t.status]} · {t.createdBy === 'owner' ? '직접 씀' : 'AI 제안'}
                  </small>
                </b>
                <small>
                  {t.why} · {when(t.createdAt)}
                </small>
                {compareText(t) && <small>{compareText(t)}</small>}
                {pilotText(t) && <small>{pilotText(t)}</small>}
              </div>
              {t.status === 'won' && (
                <button
                  type="button"
                  className="primary"
                  disabled={action.busy !== null}
                  onClick={() => decide(t, 'adopt')}
                >
                  반영
                </button>
              )}
              {OPEN.includes(t.status) && (
                <button
                  type="button"
                  className="ghost"
                  disabled={action.busy !== null}
                  onClick={() => decide(t, 'drop')}
                >
                  버리기
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
