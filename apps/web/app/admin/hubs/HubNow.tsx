'use client';

import { STEP_MARK, waitingLabel } from '../../_hub/labels';
import { useHubScript } from '../../_hub/live';
import type { Hub } from '../../_hub/types';
import { ago } from '../../_lib/time-ago';

/** 한 번에 보이는 단계 수 (앞의 것은 접는다) */
const STEPS_SHOWN = 6;

/** 지금 하는 일: 목표 · 단계(✓ ● ✕) · 남은 단계. 화면 사진은 그 컴퓨터의 앱에서만 본다 */
export function HubNow({ hub }: { hub: Hub }) {
  if (!hub.now)
    return (
      <p className="note rows-empty">
        {hub.paused
          ? '멈춤 · Moda가 새로 맡기지 못해요'
          : hub.busy
            ? '다른 일을 하는 중'
            : '쉬는 중 · 맡은 일 없음'}
      </p>
    );
  return <HubNowSteps hubId={hub.id} now={hub.now} />;
}

function HubNowSteps({ hubId, now }: { hubId: string; now: NonNullable<Hub['now']> }) {
  const script = useHubScript(hubId, now.scriptId);
  const steps = script.data?.steps ?? [];
  const hidden = Math.max(0, steps.length - STEPS_SHOWN);
  const left = Math.max(0, (script.data?.planned ?? 0) - steps.length);
  const waiting = waitingLabel(now.waiting);
  return (
    <div className="hub-now">
      <div className="row">
        <b>{now.goal}</b>
        {now.dryRun && <span className="pill">미리 보기</span>}
        {now.guest && <span className="pill on">{now.guest.name} 님이 쓰는 중</span>}
        {now.origin === 'local' && <span className="pill">앱에서 바로</span>}
        {now.status === 'escalated' && <span className="pill on">Moda에게 묻는 중</span>}
        {waiting && <span className="pill on">{waiting}</span>}
      </div>
      {now.startedAt && <small className="note">{ago(now.startedAt)} 시작</small>}
      {script.error && <p className="error">{script.error}</p>}
      <ol className="hub-steps" aria-label="단계">
        {hidden > 0 && <li className="note">앞의 {hidden}단계</li>}
        {steps.slice(hidden).map((s, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 단계는 추가만 되고 순서가 바뀌지 않는다
          <li key={hidden + i} className={`hub-step ${s.state}`}>
            <span aria-hidden>{STEP_MARK[s.state]}</span> {s.label}
          </li>
        ))}
        {left > 0 && <li className="note">남은 {left}단계</li>}
      </ol>
    </div>
  );
}
