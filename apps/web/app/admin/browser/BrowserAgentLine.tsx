'use client';

import { useEffect, useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { BrowserLive } from '../../_task/types';
import { ModaFace } from '../../_ui/ModaFace';
import { type LiveJob, minutesLeft, stepLabel } from '../chats/chat-browser';

const OWNER = '/api/p/browser-tabs/screen/owner';
/** 단계 · 남은 시간을 다시 그리는 간격 */
const CLOCK_MS = 5_000;
/** 브라우저 일을 하는 역할 (task/agent-roles.json의 browser) */
export const AGENT_LABEL = '브라우저 에이전트';

// 브라우저 창의 화면 위 한 줄 (콘솔 U4b 2026-12-07, docs/브라우저.md 12장): 지금 보는 탭을 에이전트가 쓰고 있으면
// "브라우저 에이전트 · 누르는 중"과 [내가 하기], 내가 쥔 동안은 남은 시간과 [돌려주기] (POST screen/owner, 대화 옆 칸과 같은 길).
// 같이 하기로 멈춘 탭은 대화의 카드에서 돌려준다. 에이전트의 탭이 아니면 아무것도 그리지 않는다
export function BrowserAgentLine({
  job,
  onChanged,
}: {
  /** 지금 탭을 쓰는 일 (없으면 null) */
  job: LiveJob | null;
  /** 주인을 바꾼 뒤 서버가 준 새 목록 */
  onChanged: (live: BrowserLive) => void;
}) {
  const action = useAction();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  if (!job || job.done) return null;

  const held = job.owner === 'me' && minutesLeft(job.holdUntil, now) > 0;
  async function own(owner: 'me' | 'task') {
    if (!job) return;
    const reply = await action.run(owner, () =>
      api<BrowserLive>('POST', OWNER, { taskId: job.taskId, owner }),
    );
    if (reply?.ok) onChanged(reply.data);
  }

  const state = job.help
    ? '도와주세요 · 화면에서 직접 하고 대화의 카드에서 돌려주기'
    : held
      ? `내가 쓰는 중 · ${minutesLeft(job.holdUntil, now)}분 (AI는 기다려요)`
      : stepLabel(job, now);
  return (
    <div className="browser-agent-line" role="status" data-held={held ? 'on' : 'off'}>
      <ModaFace size={18} />
      <b>{AGENT_LABEL}</b>
      <span className="clamp-1">{state}</span>
      {job.canHold &&
        (held ? (
          <button
            type="button"
            className="cta small"
            disabled={action.busy !== null}
            onClick={() => void own('task')}
          >
            돌려주기
          </button>
        ) : (
          <button
            type="button"
            className="ghost small"
            disabled={action.busy !== null}
            onClick={() => void own('me')}
          >
            내가 하기
          </button>
        ))}
      {action.problem && <span className="error">{action.problem}</span>}
    </div>
  );
}
