// 대화 옆 칸 브라우저 화면 (2026-11-30): 그 대화의 브라우저 일이 쓰는 탭만 보여 준다.
// 서버(GET /api/p/browser-tabs/screen/live · 흘려보내기 screen/live/stream)는 공간의 도는 브라우저 일을 모두 알려 주고,
// 여기서 이 대화의 작업만 고른다. 다른 대화의 일 · 사람이 연 탭은 보이지 않는다 (일 → 탭 id는 러너가 알린 것만).
// 2026-12-01: 맡기자마자 연다(러너를 기다림 · 탭을 여는 중), 같이 하기는 도와주세요, 내가 쥔 동안은 남은 시간,
// 2026-12-03 탭 주인 하나: 탭의 주인은 일(task) 또는 관리자(me). 예전의 사람 우선 기다림 · 지금 하게 하기는 없앴다.
// 끝나도 접지 않고 마지막 화면을 둔다 (사용자가 접거나 닫을 때만)
// 2026-12-05 "일하는 중" 층: 러너의 관문이 알린 단계(누르는 중 · 입력하는 중)와 누른 자리, 걸린 시간

import type { BrowserLive, ChatTeamMember } from '../../_task/types';

/** 서버가 알린 도는 브라우저 일 하나 */
export type LiveJob = BrowserLive['jobs'][number];
/** 대화의 끝나지 않은 작업 한 줄 (대화 상세의 team) */
export type TeamTask = Pick<ChatTeamMember, 'taskId' | 'kind' | 'status' | 'version'>;

/** 브라우저 일의 종류 (task-kinds.json) */
const BROWSE = 'browse';

/** 옆 칸의 상태: 러너를 기다림 · 탭을 여는 중 · AI가 쓰는 중 · 내가 쓰는 중 · 같이 하기(도와주세요) · 끝남 */
export type Phase = 'queued' | 'opening' | 'live' | 'held' | 'help' | 'done';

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
    // 같이 하기 결재를 기다리는 동안만 도와주세요. 돌려주기로 다시 대기열에 가면 러너를 기다린다
    if (task?.status === 'waiting') return 'help';
    if (task?.status === 'queued') return 'queued';
    return task ? 'opening' : 'done';
  }
  // 서버가 알린 주인, 그 뒤 남은 시간이 지났으면 일에게 (다음 알림 전에도 화면이 맞게)
  if (job.owner === 'me' && (!job.holdUntil || Date.parse(job.holdUntil) > now)) return 'held';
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

/** 관리자가 탭을 쥔 남은 시간 (분, 올림) */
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

/** 단계 이름 (러너 cdp-step.ts의 종류) */
const STEP_LABELS: Record<NonNullable<LiveJob['step']>['kind'], string> = {
  read: '페이지 읽는 중',
  look: '화면 보는 중',
  click: '누르는 중',
  type: '입력하는 중',
  scroll: '굴리는 중',
  navigate: '이동하는 중',
};
/** 명령이 이만큼 없으면 생각하는 중 */
export const THINKING_MS = 5_000;

/** AI가 쓰는 동안의 단계. 관문이 없는 일(둘러보기)은 단계를 모른다 */
export function stepLabel(job: LiveJob | null, now: number): string {
  const step = job?.step;
  if (!step) return '일하는 중';
  if (now - Date.parse(step.at) > THINKING_MS) return '생각하는 중';
  return STEP_LABELS[step.kind];
}

/** 걸린 시간: 42초 · 3분 · 1시간 5분 */
export function elapsedOf(startedAt: string | null | undefined, now: number): string {
  if (!startedAt) return '';
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  if (seconds < 60) return `${seconds}초`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분`;
  return `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
}

/** 대화의 작업 줄에 붙는 한 줄: 브라우저 · 입력하는 중 · 42초. 도는 동안만 */
export function browseLine(shown: Shown | null, now: number): string | null {
  if (!shown?.job) return null;
  const { job, phase } = shown;
  if (phase === 'live')
    return ['브라우저', stepLabel(job, now), elapsedOf(job.startedAt, now)].join(' · ');
  if (phase === 'held') return '브라우저 · 내가 쓰는 중';
  if (phase === 'help') return '브라우저 · 도와주세요';
  return null;
}

/** AI가 마지막으로 누른 자리 (CSS px). 누르기가 아니면 null */
export function cursorOf(job: LiveJob | null): { x: number; y: number; key: string } | null {
  const step = job?.step;
  if (step?.kind !== 'click' || step.x === null || step.y === null) return null;
  return { x: step.x, y: step.y, key: step.at };
}
