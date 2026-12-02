'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { useGolden } from '../../_task/live';
import type { Golden } from '../../_task/types';

const CONFLICT = '이미 바뀐 과제예요. 최신 내용을 다시 읽었어요';

const STATUS: Record<string, string> = { proposed: '후보', active: '고름', retired: '내림' };

// 골든 과제 (Moda 2 S4a, D10): Moda가 올린 후보를 한 번 고르고(고르기 · 내리기), 지금 한 번 돌린다.
// 매주 한 번은 서버가 고른 과제를 K번씩 돌리고 검토 에이전트가 채점한다 (pass^k = K번 모두 통과한 과제의 몫)
export function GoldenPanel() {
  const golden = useGolden();
  const action = useAction();
  const list = golden.data;

  function decide(g: Golden, to: 'activate' | 'retire') {
    void action.run(
      `${to}:${g.id}`,
      () => api('POST', `/api/golden/${g.id}/${to}`, { version: g.version }),
      {
        done: to === 'activate' ? '골랐어요' : '내렸어요',
        reload: golden.reload,
        conflict: CONFLICT,
      },
    );
  }

  function runNow() {
    void action.run('run', () => api('POST', '/api/golden/run', {}), {
      done: '돌리기 시작',
      reload: golden.reload,
    });
  }

  const row = (g: Golden) => (
    <li key={g.id} className="item">
      <div className="item-main">
        <b>
          {g.title} <small>· {STATUS[g.status] ?? g.status}</small>
        </b>
        <small>
          완료 조건 {g.criteria.length}개{g.note ? ` · ${g.note}` : ''} · {when(g.createdAt)}
          {g.last ? ` · 마지막 ${g.last.passed}/${g.last.runs} 통과 (채점 ${g.last.scored})` : ''}
        </small>
      </div>
      {g.status !== 'active' && (
        <button
          type="button"
          className="ghost"
          disabled={action.busy !== null}
          onClick={() => decide(g, 'activate')}
        >
          고르기
        </button>
      )}
      {g.status !== 'retired' && (
        <button
          type="button"
          className="ghost"
          disabled={action.busy !== null}
          onClick={() => decide(g, 'retire')}
        >
          내리기
        </button>
      )}
    </li>
  );

  if (!list)
    return golden.error ? (
      <p className="error">{golden.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const active = list.goldens.filter((g) => g.status === 'active');
  const proposed = list.goldens.filter((g) => g.status === 'proposed');
  const retired = list.goldens.filter((g) => g.status === 'retired');
  return (
    <>
      <p className="note">
        스킬 · 지시문 · 엔진이 나아지는지 재는 과제예요. 고른 과제는 매주 한 번 같은 지시로 {list.k}
        번씩 돌고 검토 에이전트가 채점해요. 사용량이 들어요 (고른 과제 수 × {list.k}번).
      </p>
      {action.problem && <p className="error">{action.problem}</p>}
      <section className="panel" aria-labelledby="golden-batches">
        <div className="sec-title flat">
          <h2 id="golden-batches">최근 결과</h2>
          <button
            type="button"
            className="primary"
            disabled={action.busy !== null || active.length === 0}
            onClick={runNow}
          >
            지금 돌리기
          </button>
        </div>
        {list.batches.length === 0 ? (
          <p className="rows-empty">아직 돌린 적 없음</p>
        ) : (
          <ul className="list" aria-label="묶음">
            {list.batches.map((b) => (
              <li key={b.batch} className="list-cell">
                {b.batch} · 과제 {b.goldens}개 · pass^{list.k}{' '}
                {b.passK === null ? '채점 중' : `${b.passK}%`}{' '}
                <span className="label-mono">{when(b.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {[
        { key: 'active', name: '고른 과제', rows: active },
        { key: 'proposed', name: 'Moda가 올린 후보', rows: proposed },
        { key: 'retired', name: '내린 과제', rows: retired },
      ].map((group) => (
        <section key={group.key} className="panel" aria-labelledby={`golden-${group.key}`}>
          <div className="sec-title flat">
            <h2 id={`golden-${group.key}`}>{group.name}</h2>
          </div>
          {group.rows.length === 0 ? (
            <p className="rows-empty">없음</p>
          ) : (
            <ul className="list" aria-label={group.name}>
              {group.rows.map(row)}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}
