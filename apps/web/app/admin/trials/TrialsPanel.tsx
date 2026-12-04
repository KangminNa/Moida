'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { useTrials } from '../../_task/live';
import type { Trial } from '../../_task/types';
import { TRIAL_KINDS, type TrialBody, TrialForm } from './TrialForm';

const CONFLICT = '이미 바뀐 견주기예요. 최신 내용을 다시 읽었어요';

const STATUS: Record<Trial['status'], string> = {
  proposed: '승인 대기',
  running: '골든 과제로 견주는 중',
  piloting: '시범 중',
  won: '이김 · 반영 대기',
  adopted: '반영함',
  dropped: '거둠',
};
const OPEN = new Set<Trial['status']>(['proposed', 'running', 'piloting', 'won']);

type Pair = { new?: number | null; now?: number | null; pilot?: number | null };
type Result = {
  golden?: { passK?: Pair; tokens?: Pair; costOk?: boolean; won?: boolean };
  pilot?: Pair;
};

const pct = (n: number | null | undefined) => (n === null || n === undefined ? '-' : `${n}%`);

/** 결과 한 줄: 골든 과제의 pass^k · 토큰, 시범의 한 번에 통과한 몫 */
function resultLine(t: Trial, k: number): string | null {
  const r = (t.result ?? {}) as Result;
  const parts: string[] = [];
  if (r.golden) {
    const g = r.golden;
    parts.push(`pass^${k} 새 ${pct(g.passK?.new)} · 지금 ${pct(g.passK?.now)}`);
    if (g.tokens) parts.push(`토큰 새 ${g.tokens.new ?? '-'} · 지금 ${g.tokens.now ?? '-'}`);
    if (g.costOk === false) parts.push(`비용이 여유 ${t.costMargin}%를 넘음`);
  }
  if (r.pilot) parts.push(`시범 ${pct(r.pilot.pilot)} · 지금 ${pct(r.pilot.now)}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

// 설정 견주기 (docs/운영.md 13.5 P7 · D27): Moda가 올리거나 관리자가 연 견주기를 승인하면 골든 과제로 새 설정 · 지금 설정을
// K번씩 돌려 pass^k와 토큰을 견준다. 새 설정이 같거나 낫고 비용이 여유 안이면 일의 일부로 시범, 이기면 관리자가 반영한다
export function TrialsPanel() {
  const trials = useTrials();
  const action = useAction();
  const list = trials.data;

  function act(t: Trial, verb: 'approve' | 'adopt' | 'drop') {
    if (verb === 'drop' && !window.confirm(`${t.candidate} 견주기를 거둘까요? 되돌릴 수 없어요`))
      return;
    void action.run(
      `${verb}:${t.id}`,
      () => api('POST', `/api/config-trials/${t.id}/${verb}`, { version: t.version }),
      {
        done: verb === 'approve' ? '견주기 시작' : verb === 'adopt' ? '반영했어요' : '거뒀어요',
        reload: trials.reload,
        conflict: CONFLICT,
      },
    );
  }

  function open(body: TrialBody) {
    void action.run('create', () => api('POST', '/api/config-trials', body), {
      done: '견주기를 열었어요',
      reload: trials.reload,
    });
  }

  if (!list)
    return trials.error ? (
      <p className="error">{trials.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  const row = (t: Trial) => {
    const result = resultLine(t, list.rules.k);
    return (
      <li key={t.id} className="item">
        <div className="item-main">
          <b>
            {TRIAL_KINDS[t.kind]} {t.current || '기본'} → {t.candidate}{' '}
            <small>· {STATUS[t.status]}</small>
          </b>
          <small>
            {t.agentName ?? (t.kind === 'prompt' ? '모든 에이전트' : '에이전트')} ·{' '}
            {t.proposedBy === 'ai' ? 'Moda 에이전트가 올림' : '관리자가 엶'} · {when(t.createdAt)}
            {t.reason ? ` · ${t.reason}` : ''}
          </small>
          {result && <small>{result}</small>}
          {t.note && <small>{t.note}</small>}
        </div>
        {t.status === 'proposed' && (
          <button
            type="button"
            className="cta small"
            disabled={action.busy !== null}
            onClick={() => act(t, 'approve')}
          >
            승인
          </button>
        )}
        {t.status === 'won' && (
          <button
            type="button"
            className="cta small"
            disabled={action.busy !== null}
            onClick={() => act(t, 'adopt')}
          >
            반영
          </button>
        )}
        {OPEN.has(t.status) && (
          <button
            type="button"
            className="ghost"
            disabled={action.busy !== null}
            onClick={() => act(t, 'drop')}
          >
            거두기
          </button>
        )}
      </li>
    );
  };

  const live = list.trials.filter((t) => OPEN.has(t.status));
  const done = list.trials.filter((t) => !OPEN.has(t.status));
  return (
    <>
      <p className="note">
        승인하면 그 에이전트의 고른 골든 과제를 새 설정 · 지금 설정으로 {list.rules.k}번씩 돌려
        견줘요 (사용량이 들어요). 새 설정이 같거나 낫고 비용이 여유 안이면 일의 {list.rules.share}
        %에 시범으로 쓰고(엔진은 시범 없이), 이기면 반영할지 골라요.
      </p>
      {action.problem && <p className="error">{action.problem}</p>}
      <section className="panel" aria-labelledby="trial-new">
        <div className="sec-title flat">
          <h2 id="trial-new">새 견주기</h2>
        </div>
        <TrialForm
          choices={list.choices}
          margin={list.rules.margin}
          busy={action.busy !== null}
          onSubmit={open}
        />
      </section>
      <section className="panel" aria-labelledby="trial-live">
        <div className="sec-title flat">
          <h2 id="trial-live">진행 중</h2>
        </div>
        {live.length === 0 ? (
          <p className="rows-empty">진행 중인 견주기 없음</p>
        ) : (
          <ul className="list" aria-label="진행 중인 견주기">
            {live.map(row)}
          </ul>
        )}
      </section>
      <section className="panel" aria-labelledby="trial-done">
        <div className="sec-title flat">
          <h2 id="trial-done">끝난 견주기</h2>
        </div>
        {done.length === 0 ? (
          <p className="rows-empty">없음</p>
        ) : (
          <ul className="list" aria-label="끝난 견주기">
            {done.map(row)}
          </ul>
        )}
      </section>
    </>
  );
}
