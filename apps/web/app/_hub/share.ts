import type { HubAsk } from './types';

// 다른 사람에게 준 허락의 기간 (O5b 2026-12-23, docs/팀.md 7장). "오늘"은 허락하는 사람의 자정이라 브라우저가 셈한다

export type ShareTerm = HubAsk['term'];

export const TERM_LABEL: Record<ShareTerm, string> = {
  hour: '1시간',
  today: '오늘까지',
  open: '거둘 때까지',
};

/** 끝나는 때 (서버에 보내는 값). open은 null */
export function untilOf(term: ShareTerm, now: Date = new Date()): string | null {
  if (term === 'open') return null;
  if (term === 'hour') return new Date(now.getTime() + 3600_000).toISOString();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
}

/** "15:30까지" · "12월 25일까지" · "오늘까지" · "거둘 때까지" */
export function untilLabel(until: string | null, now: Date = new Date()): string {
  if (until === null) return TERM_LABEL.open;
  if (until === untilOf('today', now)) return TERM_LABEL.today;
  const at = new Date(until);
  if (at.toDateString() !== now.toDateString())
    return `${at.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}까지`;
  const clock = at.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${clock}까지`;
}
