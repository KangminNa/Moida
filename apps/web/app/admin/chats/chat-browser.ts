// 대화 옆 칸 브라우저 화면 (2026-11-30): 그 대화의 브라우저 일이 쓰는 탭만 보여 준다.
// 서버(GET /api/p/browser-tabs/screen/live · 흘려보내기 screen/live/stream)는 공간의 도는 브라우저 일을 모두 알려 주고,
// 여기서 이 대화의 작업만 고른다. 다른 대화의 일 · 사람이 연 탭은 보이지 않는다 (일 → 탭 id는 러너가 알린 것만).
// 2026-12-01: 맡기자마자 연다(러너를 기다림 · 탭을 여는 중), 같이 하기는 도와주세요, 내가 하기는 남은 시간,
// 끝나도 접지 않고 마지막 화면을 둔다 (사용자가 접거나 닫을 때만)

import type { BrowserLive, ChatTeamMember } from '../../_task/types';

/** 서버가 알린 도는 브라우저 일 하나 */
export type LiveJob = BrowserLive['jobs'][number];
/** 대화의 끝나지 않은 작업 한 줄 (대화 상세의 team) */
export type TeamTask = Pick<ChatTeamMember, 'taskId' | 'kind' | 'status'>;

/** 기다린 지 이만큼 지나면 "지금 하게 하기"를 띄운다 */
export const STUCK_MS = 10 * 60_000;
/** 브라우저 일의 종류 (task-kinds.json) */
const BROWSE = 'browse';

/**
 * 옆 칸의 상태: 러너를 기다림 · 탭을 여는 중 · 보는 중 · 내가 하는 중 · 사람이 쓰는 중이라 기다림 ·
 * 오래 기다림(지금 하게 하기) · 같이 하기(도와주세요) · 끝남
 */
export type Phase = 'queued' | 'opening' | 'live' | 'held' | 'waiting' | 'stuck' | 'help' | 'done';

/** 옆 칸이 보일 일 하나: 아직 러너가 알리지 않았으면 job이 없다 */
export type Shown = { taskId: string; job: LiveJob | null; phase: Phase };

/**
 * 이 대화의 일: 대화의 작업(ids) 가운데 도는 것, 없으면 끝난 것. 같은 상태면 나중에 알려진 것(목록의 뒤).
 * 대화의 작업이 아니면 고르지 않는다
 */
export function jobOf(jobs: readonly LiveJob[], ids: ReadonlySet<string>): LiveJob | null {
  const mine = jobs.filter((j) => ids.has(j.taskId));
  return mine.filter((j) => !j.done).at(-1) ?? mine.at(-1) ?? null;
}

/** 알린 일의 상태. task는 대화의 끝나지 않은 작업 줄 (없으면 끝났다) */
export function phaseOf(job: LiveJob, now: number, task?: TeamTask): Phase {
  if (job.done) return 'done';
  if (job.help) {
    // 같이 하기 결재를 기다리는 동안만 도와주세요. 이어서 하기로 다시 대기열에 가면 러너를 기다린다
    if (task?.status === 'waiting') return 'help';
    if (task?.status === 'queued') return 'queued';
    return task ? 'opening' : 'done';
  }
  if (job.holdUntil && Date.parse(job.holdUntil) > now) return 'held';
  if (job.waiting !== null) {
    const since = job.waitingSince ? Date.parse(job.waitingSince) : now;
    return now - since >= STUCK_MS ? 'stuck' : 'waiting';
  }
  return job.tabId ? 'live' : 'opening';
}

/**
 * 옆 칸에 보일 것: 러너가 알린 이 대화의 도는 일 → 맡겼지만 아직 알리지 않은 브라우저 일(러너를 기다림 · 탭을 여는 중) →
 * 끝난 일의 마지막 화면 (서버가 목록에서 뺐으면 last, 기억한 마지막 일). 아무것도 없으면 null (칸을 열지 않는다)
 */
export function shownOf(
  jobs: readonly LiveJob[],
  ids: ReadonlySet<string>,
  team: readonly TeamTask[],
  last: LiveJob | null,
  now: number,
): Shown | null {
  const open = new Map(team.map((t) => [t.taskId, t]));
  const mine = jobs.filter((j) => ids.has(j.taskId));
  const running = mine
    .map((job) => ({ taskId: job.taskId, job, phase: phaseOf(job, now, open.get(job.taskId)) }))
    .filter((s) => s.phase !== 'done');
  const live = running.at(-1);
  if (live) return live;
  const told = new Set(mine.map((j) => j.taskId));
  const waiting = team.filter((t) => t.kind === BROWSE && !told.has(t.taskId)).at(-1);
  if (waiting && (waiting.status === 'queued' || waiting.status === 'running'))
    return {
      taskId: waiting.taskId,
      job: null,
      phase: waiting.status === 'queued' ? 'queued' : 'opening',
    };
  const ended = mine.at(-1) ?? (last && ids.has(last.taskId) ? last : null);
  return ended ? { taskId: ended.taskId, job: ended, phase: 'done' } : null;
}

/** 내가 하기의 남은 시간 (분, 올림) */
export function minutesLeft(until: string | null, now: number): number {
  if (!until) return 0;
  return Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000));
}

/** 앞에 본 작업 id에 새로 받은 것을 더한다 (끝난 작업은 대화의 "도는 작업"에서 빠져도 옆 칸은 마지막 화면을 보인다) */
export function known(before: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(before);
  for (const id of ids) next.add(id);
  return next;
}
