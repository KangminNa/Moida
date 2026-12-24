'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { SessionUses } from '../../_session/types';

type Plan = SessionUses['plans'][number];
type Pick = Plan['picks'][number];
type Mark = SessionUses['marks'][number]['mark'];

/** 칸 차례와 이름 (서버 PlanPack의 칸, C3b) */
const SECTIONS = [
  ['now', '지금 잇는 것'],
  ['decided', '정한 것'],
  ['similar', '비슷한 것'],
  ['ref', '참고'],
] as const;

/** 단계: 긴 답(원문 발췌 + 마지막 답 1,200자, C4b) · 원문 발췌 · 요약 · 한 줄, 예산 밖 */
const LEVELS: Record<string, string> = {
  full: '원문과 긴 답',
  raw: '원문',
  summary: '요약',
  card: '한 줄',
};

/**
 * 회차의 계획 칩 (C2 · C4a): 시작 전 계획이 고른 회차를 칸마다, 넣은 단계와 Moda가 읽었는지와 함께.
 * 앞 대화로 푼 뜻이 있으면 맨 위에 보인다 (Q1, 본 세션이 있을 때만). 틀렸으면 사람이 다음 말로 바로잡는다.
 * 빠른 모델이 고른 회차는 까닭 한 줄을 함께 보인다 (C5a). 줄마다 ⋯에서 빼기 · 늘 넣기 · 되돌리기 (그 대화의 다음 말부터). 계획 밖에서 Moda가 읽은 구간은 아래 칩으로
 */
export function ChatPlan({
  chatId,
  plan,
  from,
  until,
  onChanged,
}: {
  chatId: string;
  plan: SessionUses | null;
  /** 회차의 시작 · 다음 회차의 시작 (그 사이의 계획 · 쓰임만) */
  from: string;
  until: string | null;
  onChanged: () => unknown;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const { admin } = useTeam();
  const marking = useAction();
  if (!plan) return null;
  const inside = (at: unknown) => String(at) >= from && (until === null || String(at) < until);
  const plans = plan.plans.filter((p) => inside(p.at));
  const uses = plan.uses.filter((u) => inside(u.at));
  const picks = latest(plans);
  const reading = plans.findLast((p) => p.reading)?.reading;
  const read = (p: { sessionId: string; from: number; to: number }) =>
    uses.some(
      (u) => u.via === 'read' && u.sessionId === p.sessionId && u.from <= p.to && u.to >= p.from,
    );
  const extra = merge(uses.filter((u) => u.via === 'read' && !picks.some((p) => sameSpan(p, u))));
  if (picks.length === 0 && extra.length === 0) return null;

  const placed = picks.filter((p) => p.level !== null);
  const readCount = placed.filter(read).length;
  const markOf = (p: Pick): Mark | null =>
    plan.marks.find((m) => m.sessionId === p.sessionId && (m.n === null || m.n === p.n))?.mark ??
    null;

  function send(p: Pick, mark: Mark | 'undo', whole = false) {
    setOpen(null);
    void marking.run(
      `${p.sessionId}:${p.n}`,
      () =>
        api('POST', '/api/sessions/plan-marks', {
          requestId: crypto.randomUUID(),
          chatId,
          sessionId: p.sessionId,
          ...(whole ? {} : { n: p.n }),
          mark,
        }),
      {
        done:
          mark === 'undo'
            ? '되돌렸어요'
            : mark === 'drop'
              ? '다음 말부터 빼요'
              : '다음 말부터 늘 넣어요',
        reload: onChanged,
      },
    );
  }

  return (
    <details className="chat-plan">
      <summary className="chip">
        지난 세션 {new Set(picks.map((p) => p.sessionId)).size}
        {placed.length > 0 && ` · 읽음 ${readCount}/${placed.length}`}
        {extra.length > 0 && ` · 더 읽음 ${extra.length}`}
      </summary>
      {reading && <p className="plan-reading">이렇게 이해했어요: {reading}</p>}
      {SECTIONS.map(([section, name]) => {
        const rows = picks.filter((p) => p.section === section);
        if (rows.length === 0) return null;
        return (
          <section key={section} className="chat-plan-section">
            <h4 className="label-mono">{name}</h4>
            <ul>
              {rows.map((p) => {
                const key = `${p.sessionId}:${p.n}`;
                const mark = markOf(p);
                const seen = read(p);
                return (
                  <li
                    key={key}
                    className={`chat-plan-row${p.level === null ? ' outside' : ''}${mark === 'drop' ? ' dropped' : ''}`}
                  >
                    <span
                      className={`plan-level ${p.level ?? 'none'}`}
                      title={p.level ? `넣은 분량: ${LEVELS[p.level]}` : '예산 밖이라 넣지 않음'}
                    />
                    <Link
                      href={`/admin/sessions/${p.sessionId}?from=${p.from}`}
                      title={p.why.join('\n')}
                    >
                      {p.title ?? '제목 없음'} · {p.n}회차
                    </Link>
                    {p.via === 'choose' && p.why[0] && (
                      <small className="plan-why">{p.why[0]}</small>
                    )}
                    {p.via === 'pin' && <span className="pill">넣음</span>}
                    {mark === 'pin' && p.via !== 'pin' && (
                      <span className="pill">다음부터 넣음</span>
                    )}
                    {mark === 'drop' && <span className="pill">다음부터 뺌</span>}
                    {seen && <span className="pill on">읽음</span>}
                    {admin && (
                      <button
                        type="button"
                        className="icon-button plan-more"
                        aria-label="계획 고치기"
                        aria-expanded={open === key}
                        disabled={marking.busy !== null}
                        onClick={() => setOpen(open === key ? null : key)}
                      >
                        ⋯
                      </button>
                    )}
                    {open === key && (
                      <div className="plan-menu" role="menu">
                        {mark ? (
                          <button type="button" role="menuitem" onClick={() => send(p, 'undo')}>
                            되돌리기
                          </button>
                        ) : (
                          <>
                            <button type="button" role="menuitem" onClick={() => send(p, 'drop')}>
                              이 회차 빼기
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => send(p, 'drop', true)}
                            >
                              이 세션 빼기
                            </button>
                            <button type="button" role="menuitem" onClick={() => send(p, 'pin')}>
                              늘 넣기
                            </button>
                          </>
                        )}
                        <p className="label-mono">이 대화의 다음 말부터</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {extra.length > 0 && (
        <section className="chat-plan-section">
          <h4 className="label-mono">Moda가 더 읽은 것</h4>
          <ul className="chips">
            {extra.map((s) => (
              <li key={`${s.sessionId}:${s.from}`}>
                <Link className="chip" href={`/admin/sessions/${s.sessionId}?from=${s.from}`}>
                  {s.title ?? '제목 없음'} · {s.from}~{s.to}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {marking.problem && <p className="error">{marking.problem}</p>}
    </details>
  );
}

/** 회차 안의 마지막 계획 (Moda가 다시 부른 계획이 앞의 것을 대신한다) */
function latest(plans: readonly Plan[]): readonly Pick[] {
  return plans.at(-1)?.picks ?? [];
}

function sameSpan(
  p: { sessionId: string; from: number; to: number },
  u: SessionUses['uses'][number],
) {
  return p.sessionId === u.sessionId && p.from <= u.to && p.to >= u.from;
}

/** 같은 세션의 같은 구간은 한 줄로 */
function merge(uses: SessionUses['uses']) {
  const by = new Map<
    string,
    { sessionId: string; title: string | null; from: number; to: number }
  >();
  for (const u of uses) {
    const key = `${u.sessionId}:${u.from}`;
    by.set(key, {
      sessionId: u.sessionId,
      title: u.title,
      from: u.from,
      to: Math.max(u.to, by.get(key)?.to ?? 0),
    });
  }
  return [...by.values()];
}
