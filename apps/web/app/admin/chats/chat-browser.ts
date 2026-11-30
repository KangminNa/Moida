// 대화 옆 칸 브라우저 화면 (2026-11-30): 그 대화의 사이트 일이 쓰는 탭만 보여 준다.
// 서버(GET /api/p/browser-tabs/screen/live)는 공간의 도는 사이트 일을 모두 알려 주고, 여기서 이 대화의 작업만 고른다.
// 다른 대화의 일 · 사람이 연 탭은 보이지 않는다 (일 → 탭 id는 러너가 알린 것만).

import type { BrowserLive } from '../../_task/types';

/** 서버가 알린 도는 사이트 일 하나 */
export type LiveJob = BrowserLive['jobs'][number];

/** 기다린 지 이만큼 지나면 "지금 하게 하기"를 띄운다 */
export const STUCK_MS = 10 * 60_000;
/** 일이 끝나고 마지막 화면을 이만큼 보인 뒤 접는다 */
export const FOLD_MS = 8_000;

/** 옆 칸의 상태: 보는 중 · 사람이 쓰는 중이라 기다림 · 오래 기다림(지금 하게 하기) · 끝남 */
export type Phase = 'live' | 'waiting' | 'stuck' | 'done';

/**
 * 이 대화의 일: 대화의 작업(ids) 가운데 도는 것, 없으면 끝난 것. 같은 상태면 나중에 알려진 것(목록의 뒤).
 * 대화의 작업이 아니면 고르지 않는다
 */
export function jobOf(jobs: readonly LiveJob[], ids: ReadonlySet<string>): LiveJob | null {
  const mine = jobs.filter((j) => ids.has(j.taskId));
  return mine.filter((j) => !j.done).at(-1) ?? mine.at(-1) ?? null;
}

export function phaseOf(job: LiveJob, now: number): Phase {
  if (job.done) return 'done';
  if (job.waiting === null) return 'live';
  const since = job.waitingSince ? Date.parse(job.waitingSince) : now;
  return now - since >= STUCK_MS ? 'stuck' : 'waiting';
}

/** 앞에 본 작업 id에 새로 받은 것을 더한다 (끝난 작업은 대화의 "도는 작업"에서 빠져도 옆 칸은 마지막 화면을 보인다) */
export function known(before: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(before);
  for (const id of ids) next.add(id);
  return next;
}
