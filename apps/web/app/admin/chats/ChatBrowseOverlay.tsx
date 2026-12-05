'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { elapsedOf, type LiveJob, type Phase, stepLabel } from './chat-browser';

/** AI가 쓰는 동안 걸린 시간 · 단계를 다시 그리는 간격 */
const TICK_MS = 1_000;

// 대화 옆 칸의 "일하는 중" 층 (2026-12-05): 브라우저 화면을 감싸 지금 누가 쓰는지 한눈에 보이게 한다.
//   AI가 쓰는 중: 강조색 테두리가 천천히 숨 쉬고, 위 띠 "Moda 에이전트가 일하는 중 · [내가 하기] [멈추기]",
//                 아래 왼쪽 칩에 단계 · 걸린 시간 (누른 자리의 점 · 물결은 화면 그림이 그린다, ScreenPicture의 cursor)
//   내가 쓰는 중: 회색 테두리, 띠 "내가 쓰는 중 · N분 · [돌려주기]", 칩 "AI가 기다려요"
//   도와주세요: 강조색 테두리가 깜빡이고 띠 "도와주세요"
//   끝남: 테두리 없이 띠 "끝난 일의 화면", 칩에 마지막 단계
// 움직임 줄이기 설정이면 테두리는 그대로 서 있다 (globals.css). 단계는 종류와 자리만 온다: 입력한 글은 오지 않는다
export function ChatBrowseOverlay({
  phase,
  job,
  left,
  busy,
  onHold,
  onStop,
  children,
}: {
  phase: Phase;
  job: LiveJob | null;
  /** 내가 쥔 남은 시간 (분) */
  left: number;
  busy: boolean;
  /** 내가 하기(me) · 돌려주기(task). 붙잡을 수 없는 일이면 null */
  onHold: ((owner: 'me' | 'task') => void) | null;
  /** 멈추기 (작업 취소). 멈출 수 없으면 null */
  onStop: (() => void) | null;
  children: ReactNode;
}) {
  const ticking = phase === 'live';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [ticking]);

  const shown = phase === 'live' || phase === 'held' || phase === 'help' || phase === 'done';
  if (!shown) return <>{children}</>;
  const chip =
    phase === 'live'
      ? [stepLabel(job, now), elapsedOf(job?.startedAt, now)].filter(Boolean).join(' · ')
      : phase === 'held'
        ? 'AI가 기다려요'
        : phase === 'done' && job?.step
          ? `마지막: ${stepLabel(job, Date.parse(job.step.at))}`
          : null;

  return (
    <div className="browse-stage" data-phase={phase}>
      <div className="browse-band" role="status">
        {phase === 'live' && <span>Moda 에이전트가 일하는 중</span>}
        {phase === 'held' && <span>내가 쓰는 중 · {left}분</span>}
        {phase === 'help' && <span>도와주세요</span>}
        {phase === 'done' && <span>끝난 일의 화면</span>}
        {phase === 'live' && onHold && (
          <button type="button" className="cta small" disabled={busy} onClick={() => onHold('me')}>
            내가 하기
          </button>
        )}
        {phase === 'held' && onHold && (
          <button
            type="button"
            className="cta small"
            disabled={busy}
            onClick={() => onHold('task')}
          >
            돌려주기
          </button>
        )}
        {(phase === 'live' || phase === 'held') && onStop && (
          <button type="button" className="ghost small" disabled={busy} onClick={onStop}>
            멈추기
          </button>
        )}
      </div>
      {children}
      {chip && (
        <span className="browse-chip label-mono" aria-live="off">
          {chip}
        </span>
      )}
    </div>
  );
}
