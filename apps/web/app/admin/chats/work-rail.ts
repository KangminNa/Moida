import type { Hub } from '../../_hub/types';
import type { ChatSummary } from '../../_task/types';

/** 세션 목록을 묶는 기준: 작업 (2026-12-30부터 기본, 앱과 같은 묶음, work-list.ts) · 컴퓨터 › 프로젝트 · 상태 · 사람 (O5a) */
export type RailBy = 'work' | 'state' | 'pc' | 'who';

/** 세션의 상태 (O1): 답을 기다림 · 일하는 중 · 검토할 것 · 끝남 · 실패. 색은 이 상태에만 쓴다 */
export type WorkState = 'ask' | 'run' | 'review' | 'ok' | 'fail';

/** 세션 목록이 쓰는 대화의 칸 */
type RailChat = Pick<
  ChatSummary,
  'id' | 'state' | 'ask' | 'targetHubId' | 'projectId' | 'workDir' | 'title' | 'last' | 'ownerId'
>;
type Named = { id: string; name: string };
/** 목록의 묶음 하나와 그 안의 작은 묶음 (프로젝트). 상태로 묶으면 작은 묶음은 이름 없는 하나 */
export type RailGroup<T> = {
  key: string;
  name: string;
  count: number;
  parts: { key: string; name: string | null; rows: T[] }[];
};

/** 끝난 세션은 묶음마다 이만큼만 펴 둔다 (나머지는 "더 보기") */
const ENDED_SHOWN = 3;

/** 진행판의 칸이자 상태로 묶을 때의 차례 */
export const WORK_COLUMNS: readonly { key: string; name: string; states: readonly WorkState[] }[] =
  [
    { key: 'ask', name: '답을 기다림', states: ['ask'] },
    { key: 'run', name: '일하는 중', states: ['run'] },
    { key: 'review', name: '검토할 것', states: ['review'] },
    { key: 'ok', name: '끝남', states: ['ok', 'fail'] },
  ];

/** 상태의 이름 (점 옆의 글 · 화면 읽기) */
export const WORK_STATE: Readonly<Record<WorkState, string>> = {
  ask: '답을 기다림',
  run: '일하는 중',
  review: '검토할 것',
  ok: '끝남',
  fail: '실패',
};

/** 대화의 상태 → 세션의 상태. 묻고 끝난 회차(ask)는 끝난 것이 아니라 답을 기다리는 것이다 */
export function workState(chat: Pick<ChatSummary, 'state' | 'ask'>): WorkState {
  if (chat.state === 'working') return 'run';
  if (chat.state === 'waiting_approval') return 'review';
  if (chat.ask || chat.state === 'asking' || chat.state === 'routing') return 'ask';
  return chat.state === 'failed' ? 'fail' : 'ok';
}

/** 사람이나 Moda가 풀어야 하는 합치기의 결과 (O4a) */
const UNMERGED = ['conflict', 'left', 'failed'];

/** 나눈 일(작업)의 상태 → 세션의 상태. 끝났어도 합치지 못했으면(merge) 볼 것이 남은 것 */
export function kidState(status: string, merge: string | null = null): WorkState {
  if (status === 'done') return unmerged(merge) ? 'review' : 'ok';
  // 고르지 않은 후보 (O4b): 멈췄어도 실패가 아니다
  if (merge === 'closing' || merge === 'passed') return 'ok';
  return status === 'failed' || status === 'cancelled' ? 'fail' : 'run';
}

export function unmerged(merge: string | null): boolean {
  return UNMERGED.includes(merge ?? '');
}

/** 나눈 일의 사본을 세션의 사본에 합친 결과 (O4a). 아직이면 null */
export function mergeLabel(merge: string | null): string | null {
  if (merge === 'waiting' || merge === 'checking') return '합치는 중';
  if (merge === 'merged') return '합침';
  if (merge === 'closing' || merge === 'passed') return '고르지 않음';
  if (merge === 'none') return '바뀐 것 없음';
  if (merge === 'conflict') return '충돌';
  return unmerged(merge) ? '합치지 못함' : null;
}

/** 폴더 경로의 마지막 이름 (Windows의 \ 도) */
export function folderName(path: string | null): string | null {
  if (!path) return null;
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** 세션 옆에 이름을 적는 컴퓨터. 허락받지 않은 남의 컴퓨터는 이름과 주인만 있다 */
export type WorkPlace = Pick<Hub, 'id' | 'name' | 'ownerId'> & { now?: Hub['now'] };

/** 세션의 컴퓨터 이름 (없는 허브면 "없는 컴퓨터") */
export function computerName(targetHubId: string | null, hubs: readonly Named[]): string {
  if (!targetHubId) return '서버';
  return hubs.find((h) => h.id === targetHubId)?.name ?? '없는 컴퓨터';
}

/** 세션이 속한 프로젝트: 이어 둔 프로젝트 → 작업 폴더 → 없음 */
export function projectOf(
  chat: Pick<RailChat, 'projectId' | 'workDir'>,
  projects: readonly Named[],
): { key: string; name: string | null } {
  const project = projects.find((p) => p.id === chat.projectId);
  if (project) return { key: project.id, name: project.name };
  if (chat.workDir) return { key: chat.workDir, name: folderName(chat.workDir) };
  return { key: 'none', name: null };
}

/** 목록의 묶음들. 빈 묶음은 뺀다. 컴퓨터로 묶으면 서버 → 허브 목록 차례 → 없는 컴퓨터, 그 안은 프로젝트(최근 것부터) */
export function railGroups<T extends RailChat>(
  chats: readonly T[],
  by: RailBy,
  hubs: readonly Pick<Hub, 'id' | 'name'>[],
  projects: readonly Named[] = [],
  /** 컴퓨터로 묶을 때 맨 위에 둘 허브 (앱에서 연 "이 컴퓨터", ?pc=) */
  first: string | null = null,
  /** 사람으로 묶을 때의 사람들 (이 차례로, 나부터) */
  people: readonly { ownerId: string | null; name: string }[] = [],
): RailGroup<T>[] {
  if (by === 'state')
    return WORK_COLUMNS.map((g) => ({
      key: g.key,
      name: g.name,
      rows: chats.filter((c) => g.states.includes(workState(c))),
    }))
      .filter((g) => g.rows.length > 0)
      .map(({ key, name, rows }) => ({
        key,
        name,
        count: rows.length,
        parts: [{ key, name: null, rows }],
      }));
  if (by === 'who')
    return people
      .map((who) => {
        const rows = chats.filter((c) => c.ownerId === who.ownerId);
        const parts = partsOf(rows, projects);
        return { key: who.ownerId ?? 'admin', name: who.name, count: rows.length, parts };
      })
      .filter((g) => g.count > 0);
  const known = new Set(hubs.map((h) => h.id));
  const keyOf = (c: T) =>
    !c.targetHubId ? 'server' : known.has(c.targetHubId) ? c.targetHubId : 'gone';
  const groups = [{ id: 'server', name: '서버' }, ...hubs, { id: 'gone', name: '없는 컴퓨터' }]
    .map((pc) => {
      const rows = chats.filter((c) => keyOf(c) === pc.id);
      return { key: pc.id, name: pc.name, count: rows.length, parts: partsOf(rows, projects) };
    })
    .filter((g) => g.count > 0);
  return groups.sort((a, b) => Number(b.key === first) - Number(a.key === first));
}

/** 프로젝트로 나눈다 (처음 나온 차례 = 최근 것부터, 프로젝트 없는 것은 맨 위) */
function partsOf<T extends RailChat>(rows: readonly T[], projects: readonly Named[]) {
  const parts = new Map<string, { key: string; name: string | null; rows: T[] }>();
  for (const row of rows) {
    const { key, name } = projectOf(row, projects);
    const part = parts.get(key) ?? { key, name, rows: [] };
    part.rows.push(row);
    parts.set(key, part);
  }
  return [...parts.values()].sort((a, b) => Number(a.name !== null) - Number(b.name !== null));
}

/** 목록의 차례로 세션을 늘어놓는다 (Alt ↑↓) */
export function railOrder<T extends RailChat>(...args: Parameters<typeof railGroups<T>>): T[] {
  return railGroups<T>(...args).flatMap((g) => g.parts.flatMap((p) => p.rows));
}

/** 펴 둘 줄: 끝나지 않은 것 모두 · 끝난 것 몇 개 · 지금 보는 것 */
export function railShown<T extends RailChat>(
  rows: readonly T[],
  at: string | null,
  ended: number = ENDED_SHOWN,
): T[] {
  let left = ended;
  return rows.filter((c) => {
    const state = workState(c);
    if (state !== 'ok' && state !== 'fail') return true;
    left -= 1;
    return left >= 0 || c.id === at;
  });
}

/** 찾기 칸의 글로 거른다 (이름 · 마지막 한 줄, 대소문자 무시). 비면 그대로 */
export function railFind<T extends RailChat>(chats: readonly T[], text: string): T[] {
  const q = text.trim().toLowerCase();
  if (!q) return [...chats];
  return chats.filter((c) => `${c.title} ${c.last?.text ?? ''}`.toLowerCase().includes(q));
}
