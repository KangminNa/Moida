'use client';

import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useLoopBoard } from '../../../_search/live';
import type { LoopRun } from '../../../_search/types';
import { when } from '../../../_task/labels';

const KIND: Record<LoopRun['kind'], string> = {
  judge: '판정',
  tune: '제안',
  credit: '도움 세기',
};
const STATUS: Record<LoopRun['status'], string> = {
  open: '도는 중',
  done: '끝남',
  failed: '한 것 없음',
};

/** 0~1 값을 백분율 한 자리로 (없으면 –) */
function percent(value: number | null): string {
  return value === null ? '–' : `${Math.round(value * 1000) / 10}%`;
}

/** 루프 일의 결과 한 줄 */
function resultText(run: LoopRun): string {
  const r = run.result ?? {};
  if (run.kind === 'judge') return `카드 ${run.cards}장 · 판정 ${Number(r.judged ?? 0)}개`;
  if (run.kind === 'tune') return r.trialId ? '견주기 하나 제안' : '제안 없음';
  return `규칙 ${Number(r.rules ?? 0)}개 셈 · 내림 ${Number(r.retired ?? 0)}개`;
}

// 성적판: 지난 7일 검색 · 빈 결과 · 판정한 질문 · nDCG@10과 오늘의 루프 일.
// 루프는 10분마다 스스로 돌고(하루 한 번씩), 관리자는 판정 · 제안을 오늘 바로 돌릴 수 있다
export function LoopPanel() {
  const board = useLoopBoard();
  const action = useAction();
  const m = board.data?.metrics;
  const runs = board.data?.runs;

  function runNow(kind: 'judge' | 'tune') {
    void action.run(kind, () => api('POST', '/api/search/loop/run', { kind }), {
      done: kind === 'judge' ? '판정 일 맡김' : '제안 일 맡김',
      reload: board.reload,
    });
  }

  return (
    <section className="panel" aria-labelledby="loop-board">
      <div className="sec-title flat">
        <h2 id="loop-board">지난 7일</h2>
      </div>
      <p className="note">
        Moda 에이전트가 하루 한 번 검색 결과를 판정하고, 그 판정으로 규칙 · 가중치 바꾸기를
        제안해요. 서버가 지금 규칙과 견주어 보고, 통과하면 질문의 20%로 시범을 돌려요.
      </p>
      {(board.error ?? action.problem) && <p className="error">{board.error ?? action.problem}</p>}
      {m === undefined ? (
        !board.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <dl className="kv">
          <dt>검색</dt>
          <dd>{m.searches}</dd>
          <dt>빈 결과</dt>
          <dd>
            {m.empty} ({percent(m.searches === 0 ? null : m.empty / m.searches)})
          </dd>
          <dt>판정한 질문</dt>
          <dd>{m.judgedKeys}</dd>
          <dt>nDCG@10</dt>
          <dd>
            {percent(m.ndcg)} · 판정 없는 카드 {m.unjudged}장
          </dd>
        </dl>
      )}
      <div className="sec-title flat">
        <h2>오늘의 루프</h2>
        <div className="row">
          <button
            type="button"
            className="ghost"
            disabled={action.busy !== null}
            onClick={() => runNow('judge')}
          >
            판정 지금
          </button>
          <button
            type="button"
            className="ghost"
            disabled={action.busy !== null}
            onClick={() => runNow('tune')}
          >
            제안 지금
          </button>
        </div>
      </div>
      {runs === undefined ? null : runs.length === 0 ? (
        <p className="rows-empty">아직 루프 일 없음</p>
      ) : (
        <ul className="list" aria-label="루프 일 목록">
          {runs.map((run) => (
            <li key={run.id} className="item">
              <div className="item-main">
                <b>
                  {KIND[run.kind]} <small>· {run.day}</small>
                </b>
                <small>
                  {STATUS[run.status]} · {resultText(run)} · {when(run.createdAt)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
