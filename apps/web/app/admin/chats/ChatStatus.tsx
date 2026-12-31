'use client';

import { useEffect, useState } from 'react';
import { ModaFace, type ModaMood } from '../../_ui/ModaFace';

/** 대화의 상태 → 얼굴 · 말 (서버 ChatListView의 state) */
const SHOWN: Record<string, { mood: ModaMood; text: string }> = {
  working: { mood: 'work', text: '일하는 중' },
  waiting_approval: { mood: 'wait', text: '승인 기다리는 중' },
  done: { mood: 'idle', text: '다 했어요' },
  failed: { mood: 'fail', text: '막혔어요' },
  /** 사람 · 한도 · Moda가 멈춘 것 (서버의 state는 failed, 마지막 회차가 cancelled) */
  stopped: { mood: 'idle', text: '멈췄어요' },
  asking: { mood: 'wait', text: '답 기다리는 중' },
};

/** 일한 지 얼마나 됐는지 (분). 1분이 안 되면 null */
function minutesSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  return minutes >= 1 ? minutes : null;
}

// 대화 머리의 상태 (2026-12-10, "모다가 가만히 있으니깐 일이 끝났는지 모르겠네"): 얼굴이 상태를 따라 움직이고
// 일하는 동안은 몇 분째인지, 끝나면 "다 했어요". 일하는 동안만 30초마다 다시 센다
export function ChatStatus({ state, since }: { state: string; since: string | null }) {
  const shown = SHOWN[state];
  const working = state === 'working';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!working) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [working]);
  if (!shown) return null;
  const minutes = working ? minutesSince(since, now) : null;
  return (
    <span className={`chat-status-pill ${shown.mood}`} role="status">
      <ModaFace size={20} mood={shown.mood} />
      {shown.text}
      {minutes !== null && <small> · {minutes}분째</small>}
    </span>
  );
}
