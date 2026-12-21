'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ago } from '../../_lib/time-ago';
import { TARGET_VERB, TURN_STATE } from '../../_session/labels';
import { useSessionTrail } from '../../_session/live';
import type { SessionTurn } from '../../_session/types';

// 세션의 회차 (C1): 사람 말 하나가 회차 하나. 번호 · 때 · 질문 · 판정 점 · 대상 칩 셋.
// 줄을 누르면 그 회차의 줄부터 읽고, 칩을 누르면 그 대상의 이력(세션을 가로질러)이 아래에 열린다
export function SessionTurns({
  sessionId,
  turns,
  onRead,
}: {
  sessionId: string;
  turns: readonly SessionTurn[];
  onRead: (from: number) => void;
}) {
  const [target, setTarget] = useState<string | null>(null);
  if (turns.length === 0) return null;
  return (
    <section className="session-turns" aria-label="회차">
      <h2 className="label-mono">회차 {turns.length}</h2>
      <ol className="list">
        {turns.map((t) => (
          <li key={t.n} className="turn-row">
            <button type="button" className="item" onClick={() => onRead(t.from)}>
              <span className="label-mono">{t.n}</span>
              <span className={`turn-dot ${t.state}`} title={`${TURN_STATE[t.state]} · ${t.why}`} />
              <span className="item-main">
                <span>{t.ask ?? '첫 사람 말 앞'}</span>
                <small>
                  {TURN_STATE[t.state] ?? t.state} · {t.why}
                  {t.startAt && ` · ${ago(String(t.startAt))}`}
                  {t.errors > 0 && ` · 실패 ${t.errors}`}
                </small>
              </span>
            </button>
            {t.targets.length > 0 && (
              <span className="chips">
                {t.targets.slice(0, 3).map((x) => {
                  const key = `${x.kind}:${x.key}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      className="chip"
                      aria-pressed={target === key}
                      title={`${key} · ${x.verbs.map((v) => TARGET_VERB[v] ?? v).join(' · ')}`}
                      onClick={() => setTarget(target === key ? null : key)}
                    >
                      {shortKey(x.key)}
                      {x.failed > 0 && <span className="pill">실패</span>}
                    </button>
                  );
                })}
              </span>
            )}
          </li>
        ))}
      </ol>
      {target && <TrailBox target={target} here={sessionId} onClose={() => setTarget(null)} />}
    </section>
  );
}

/** 대상 하나의 이력: 언제 · 어느 세션 몇 번째 회차 · 한 일 · 판정 */
function TrailBox({
  target,
  here,
  onClose,
}: {
  target: string;
  here: string;
  onClose: () => void;
}) {
  const trail = useSessionTrail(target);
  const events = trail.data?.events ?? [];
  return (
    <div className="session-trail">
      <div className="row">
        <b className="label-mono">{target}</b>
        <button type="button" className="ghost small" onClick={onClose}>
          닫기
        </button>
      </div>
      {trail.error && <p className="error">{trail.error}</p>}
      {trail.data === null ? (
        !trail.error && <p className="label-mono loading">불러오는 중…</p>
      ) : events.length === 0 ? (
        <p className="rows-empty">이력 없음</p>
      ) : (
        <ul className="list">
          {events.map((e) => (
            <li key={`${e.sessionId}:${e.n}`}>
              <Link className="item" href={`/admin/sessions/${e.sessionId}`}>
                <span className={`turn-dot ${e.state}`} title={TURN_STATE[e.state]} />
                <span className="item-main">
                  <span>{e.ask ?? '첫 사람 말 앞'}</span>
                  <small>
                    {e.sessionId === here ? '이 세션' : (e.title ?? '제목 없음')} · {e.n}회차 ·{' '}
                    {e.verbs.map((v) => TARGET_VERB[v] ?? v).join(' · ')}
                    {e.failed && ' · 실패'}
                    {e.at && ` · ${ago(String(e.at))}`}
                  </small>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 칩에는 끝부분만 (경로는 파일 이름, 명령은 그대로) */
function shortKey(key: string): string {
  const tail = key.split('/').filter(Boolean).at(-1) ?? key;
  return tail.length > 28 ? `${tail.slice(0, 27)}…` : tail;
}
