'use client';

import { useEffect, useState } from 'react';
import { elapsed, remaining, taskStatusLabel } from '../../_task/labels';
import type { ChatTeamMember } from '../../_task/types';
import { useBrowseShown } from './ChatBrowser';
import { browseLine } from './chat-browser';
import { LaneStages } from './LaneStages';

/** 걸린 시간을 다시 그리는 간격 */
const TICK_MS = 30_000;
/** 브라우저 일이 도는 동안은 걸린 시간을 초마다 */
const LIVE_TICK_MS = 1_000;

// 대화 오른쪽 칸 "에이전트가 동시에 일하는 중" (2026-11-15 화면 정리): 이 대화의 회차 · 덧붙인 말의 답 · 검토와 그 아래에서
// 끝나지 않은 작업을 한 줄씩. 고르는 것은 서버(ChatQuery.team)가 하고 여기서는 그리기만 한다. 대화를 다시 읽을 때 함께 온다.
// 일하는 작업이 없으면 칸을 그리지 않는다.
// 줄마다 지금 단계를 아이콘으로 잇는다 (LaneStages, 2026-11-26).
// 에이전트를 기다리는 줄(에이전트 기다리기, 2026-11-19)에는 기한(지나면 다 끝나지 않아도 깬다)과 "지금까지로 답하기"가 있다.
// 누르는 동작은 패널(ChatThreadPanel)이 돌리고 여기서는 부른다
// 옆 칸이 보이는 브라우저 일의 줄에는 "브라우저 · 입력하는 중 · 42초" 한 줄이 붙는다 (2026-12-05)
export function ChatTeamPanel({
  team,
  busy,
  problem,
  onHurry,
}: {
  team: readonly ChatTeamMember[];
  /** 지금 누르고 있는 줄의 동작 이름 (hurry:<작업>) */
  busy: string | null;
  problem: string | null;
  /** 없으면 깨우지 못한다 (팀원 · 남의 세션) */
  onHurry: ((taskId: string) => void) | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  const browse = useBrowseShown();
  const tick = browse?.phase === 'live' ? LIVE_TICK_MS : TICK_MS;
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), tick);
    return () => clearInterval(timer);
  }, [tick]);
  if (team.length === 0) return null;

  const working = team.filter((t) => t.status === 'running').length;
  return (
    <aside className="chat-team" aria-label="에이전트가 일하는 중">
      <h2>
        에이전트가 동시에 일하는 중 <span className="label-mono">{working}명 일하는 중</span>
      </h2>
      <ul>
        {team.map((t) => {
          const name = t.agent ?? '배정 기다리는 중';
          const dot =
            t.status === 'running' ? 'dot run' : t.status === 'queued' ? 'dot off' : 'dot half';
          return (
            <li key={t.taskId} className={t.parentId ? 'lane sub' : 'lane'}>
              <span className="agent-mark">{name.slice(0, 1)}</span>
              <div className="item-main">
                <p className="lane-top">
                  <strong className="clamp-1">{name}</strong>
                  <span className="label-mono">{elapsed(t.createdAt, now)}</span>
                </p>
                <p className="clamp-1">{t.title}</p>
                <LaneStages stage={t.stage} />
                <p className="lane-state">
                  <span className={dot} />
                  {taskStatusLabel(t.status, t.waitReason)}
                </p>
                {browse?.taskId === t.taskId && browseLine(browse, now) && (
                  <p className="lane-event label-mono">{browseLine(browse, now)}</p>
                )}
                {t.lastEvent && (
                  // 새 기록이 오면 key가 바뀌어 한 줄이 아래에서 올라온다
                  <p key={t.lastEvent} className="lane-event">
                    {t.lastEvent}
                  </p>
                )}
                {t.status === 'waiting' && t.waitReason === 'subtasks' && (
                  <p className="lane-wait">
                    {t.waitUntil && (
                      <span className="label-mono">{remaining(t.waitUntil, now)}</span>
                    )}
                    {onHurry && (
                      <button
                        type="button"
                        className="ghost"
                        disabled={busy !== null}
                        onClick={() => onHurry(t.taskId)}
                      >
                        {busy === `hurry:${t.taskId}` ? '깨우는 중…' : '지금까지로 답하기'}
                      </button>
                    )}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {problem && <p className="error">{problem}</p>}
    </aside>
  );
}
