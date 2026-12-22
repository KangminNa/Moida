'use client';

import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { usePlanStats } from '../../_session/live';
import type { SessionPlanStats } from '../../_session/types';

const KINDS = [
  ['chat', '대화'],
  ['code', '코드'],
  ['browser', '브라우저'],
] as const;

const SECTION: Record<string, string> = {
  now: '지금 잇는 것',
  decided: '정한 것',
  similar: '비슷한 것',
  ref: '참고',
};

const METHOD = [
  ['model', '빠른 모델', '세션마다 한 말을 읽고 골라요. 답이 몇 초 늦어져요'],
  ['score', '점수', '낱말과 파일이 겹친 정도로 바로 골라요'],
] as const;

/** 막대의 끝: 몫은 기본의 2배를 크게 넘지 않는다 */
const SCALE = 0.8;

/**
 * 계획 성적 (C3c · C4b · C5a): 지난 세션을 고르는 방법(빠른 모델 · 점수)과 방법마다의 성적, Moda에게 붙인 지난 세션 묶음의 칸마다 몇 회차를 넣고 그 뒤 몇 회차를 더 읽었는지,
 * 붙이는 글의 글자 예산과 모자랐던 계획, 그 비율로 고친 몫(기본 몫은 막대 위 금), 묶음에 없어서 따로 읽은 구간, 말 → 대상 사전
 */
export function PlanStats() {
  const [kind, setKind] = useState<string>('chat');
  const stats = usePlanStats(kind);
  return (
    <details className="plan-stats">
      <summary>
        <span>계획 성적</span>
        <small className="note">Moda가 지난 세션을 어떻게 골라 보는지</small>
      </summary>
      <div className="row" role="tablist" aria-label="일 종류">
        {KINDS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="chip"
            aria-selected={kind === id}
            onClick={() => setKind(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {stats.error && <p className="error">{stats.error}</p>}
      {!stats.data ? (
        !stats.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <>
          <Method stats={stats.data} onChanged={stats.reload} />
          <Budget stats={stats.data} onChanged={stats.reload} />
          <Body stats={stats.data} />
        </>
      )}
    </details>
  );
}

/** 고르는 방법 바꾸기 (다음 말부터) */
function Method({ stats, onChanged }: { stats: SessionPlanStats; onChanged: () => unknown }) {
  const saving = useAction();
  return (
    <section className="plan-methods">
      <h3 className="label-mono">고르는 방법</h3>
      <div className="plan-method-list" role="radiogroup" aria-label="지난 세션을 고르는 방법">
        {METHOD.map(([id, name, how]) => {
          const m = stats.methods.find((x) => x.by === id);
          return (
            <label key={id} className={`plan-method${stats.choose === id ? ' on' : ''}`}>
              <input
                type="radio"
                name="plan-method"
                checked={stats.choose === id}
                disabled={saving.busy !== null}
                onChange={() =>
                  void saving.run(
                    id,
                    () =>
                      api('POST', '/api/sessions/plan-prefs', {
                        requestId: crypto.randomUUID(),
                        choose: id,
                      }),
                    { done: `다음 말부터 ${name}로 골라요`, reload: onChanged },
                  )
                }
              />
              <span>
                <b>{name}</b>
                <small className="note">{how}</small>
                <small className="note">
                  {!m || m.plans === 0
                    ? '아직 기록 없음'
                    : `${m.plans}번 고름 · 넣은 ${m.placed}회차 중 ${m.read} 읽음 · 따로 찾아 읽음 ${m.extra}${m.empty > 0 ? ` · 볼 것 없음 ${m.empty}번` : ''}`}
                </small>
              </span>
            </label>
          );
        })}
      </div>
      {saving.problem && <p className="error">{saving.problem}</p>}
    </section>
  );
}

/** 붙이는 글의 길이 (C4b, 다음 말부터). 짧게 넣은 회차를 Moda가 자꾸 다시 읽으면 다음 단계를 권한다 */
function Budget({ stats, onChanged }: { stats: SessionPlanStats; onChanged: () => unknown }) {
  const saving = useAction();
  const b = stats.budget;
  const put = (budget: number) =>
    void saving.run(
      String(budget),
      () =>
        api('POST', '/api/sessions/plan-budgets', {
          requestId: crypto.randomUUID(),
          for: stats.for,
          budget,
        }),
      { done: `다음 말부터 ${chars(budget)}까지 붙여요`, reload: onChanged },
    );
  return (
    <section className="plan-budget">
      <h3 className="label-mono">붙이는 글의 길이</h3>
      <div className="row">
        {b.steps.map((n) => (
          <button
            key={n}
            type="button"
            className="chip"
            aria-pressed={b.now === n}
            disabled={saving.busy !== null}
            onClick={() => b.now !== n && put(n)}
          >
            {chars(n)}
            {n === b.base && ' (기본)'}
          </button>
        ))}
      </div>
      <p className="note">
        {b.plans === 0
          ? '길면 지난 답을 더 자세히 붙이고, 대화마다 토큰을 더 써요'
          : `이 길이로 ${b.plans}번 붙였고, ${b.short}번은 짧게 넣은 회차를 Moda가 다시 읽었어요`}
      </p>
      {b.suggest !== null && (
        <div className="row">
          <button
            type="button"
            className="cta small fit"
            disabled={saving.busy !== null}
            onClick={() => b.suggest !== null && put(b.suggest)}
          >
            {chars(b.suggest)}로 올리기
          </button>
        </div>
      )}
      {saving.problem && <p className="error">{saving.problem}</p>}
    </section>
  );
}

function chars(n: number): string {
  return `${n.toLocaleString('ko-KR')}자`;
}

function Body({ stats }: { stats: SessionPlanStats }) {
  const placed = stats.sections.reduce((n, s) => n + s.placed, 0);
  const extra = stats.reads.missed + stats.reads.outside;
  return (
    <>
      <h3 className="label-mono">점수로 고를 때의 칸 몫</h3>
      <p className="note">
        {stats.plans === 0
          ? '아직 점수로 고른 기록이 없어요. 기본 몫으로 묶어요'
          : stats.learned
            ? `최근 계획 ${stats.plans}개 · 넣은 회차 ${placed}개에서 배운 몫으로 묶어요`
            : `최근 계획 ${stats.plans}개 · 넣은 회차가 ${placed}개라 아직 기본 몫이에요 (40개부터 배워요)`}
      </p>
      <ul className="plan-stats-rows">
        {stats.sections.map((s) => (
          <li key={s.section}>
            <span className="plan-stats-name">{SECTION[s.section] ?? s.section}</span>
            <span
              className="plan-stats-bar"
              role="img"
              aria-label={`몫 ${pct(s.share)}, 기본 ${pct(s.base)}`}
            >
              <i style={{ width: `${Math.min(100, (s.share / SCALE) * 100)}%` }} />
              <b style={{ left: `${Math.min(100, (s.base / SCALE) * 100)}%` }} />
            </span>
            <span className="plan-stats-num">{pct(s.share)}</span>
            <small className="note">
              넣음 {s.placed} · 읽힘 {s.read}
              {s.dropped > 0 && ` · 뺌 ${s.dropped}`}
            </small>
          </li>
        ))}
      </ul>
      {stats.reads.total > 0 && (
        <p className="note">
          Moda가 따로 읽은 구간 {stats.reads.total}번 가운데 묶음 밖 {extra}번
          {extra > 0 &&
            ` (예산 밖으로 빠진 회차 ${stats.reads.missed} · 고르지 않은 세션 ${stats.reads.outside})`}
        </p>
      )}
      <h3 className="label-mono">말 → 대상 사전 {stats.lexicon.length}</h3>
      {stats.lexicon.length === 0 ? (
        <p className="note">세 회차 넘게 함께 나온 말과 대상이 아직 없어요</p>
      ) : (
        <ul className="chips plan-stats-lexicon">
          {stats.lexicon.map((l) => (
            <li
              key={`${l.word}>${l.target}`}
              className="chip"
              title={`함께 ${l.both}회차 · lift ${l.lift}`}
            >
              {l.word} → {l.target.slice(l.target.indexOf(':') + 1)}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}
