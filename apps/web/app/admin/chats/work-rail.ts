import type { Hub } from '../../_hub/types';
import type { ChatSummary } from '../../_task/types';

/** 세션 줄을 묶는 기준 (작업 화면 다시 그리기 2026-12-18): 상태 · 컴퓨터 */
export type RailBy = 'state' | 'pc';

/** 세션 줄이 쓰는 대화의 칸 */
type RailChat = Pick<ChatSummary, 'id' | 'state' | 'targetHubId' | 'title' | 'last'>;

/** 기다림 묶음의 상태 (승인 · 묻는 중 · 맡기 전) */
const WAITING: readonly string[] = ['waiting_approval', 'asking', 'routing'];

/** 상태 묶음 (C2): 일하는 중 · 기다림 · 끝남. 차례가 Alt ↑↓의 차례다 */
const STATE_GROUPS: readonly { name: string; states: readonly string[] }[] = [
  { name: '일하는 중', states: ['working'] },
  { name: '기다림', states: WAITING },
  { name: '끝남', states: ['done', 'failed'] },
];

/** 기다림 묶음의 상태인가 (줄에 점을 찍는다) */
export function isWaiting(state: string): boolean {
  return WAITING.includes(state);
}

/** 세션 줄의 묶음: 이름과 그 안의 줄. 빈 묶음은 뺀다. 컴퓨터로 묶으면 서버 → 허브 목록 차례 → 없는 컴퓨터 */
export function railGroups<T extends RailChat>(
  chats: readonly T[],
  by: RailBy,
  hubs: readonly Pick<Hub, 'id' | 'name'>[],
  /** 컴퓨터로 묶을 때 맨 위에 둘 허브 (앱에서 연 "이 컴퓨터", ?pc=) */
  first: string | null = null,
): { key: string; name: string; rows: T[] }[] {
  const groups =
    by === 'state'
      ? STATE_GROUPS.map((g) => ({
          key: g.name,
          name: g.name,
          rows: chats.filter((c) => g.states.includes(c.state)),
        }))
      : [
          { key: 'server', name: '서버', rows: chats.filter((c) => !c.targetHubId) },
          ...hubs.map((h) => ({
            key: h.id,
            name: h.name,
            rows: chats.filter((c) => c.targetHubId === h.id),
          })),
          {
            key: 'gone',
            name: '없는 컴퓨터',
            rows: chats.filter((c) => c.targetHubId && !hubs.some((h) => h.id === c.targetHubId)),
          },
        ];
  const shown = groups.filter((g) => g.rows.length > 0);
  const top = first ? shown.find((g) => g.key === first) : undefined;
  return top ? [top, ...shown.filter((g) => g !== top)] : shown;
}

/** 레일의 차례로 세션을 늘어놓는다 (묶음 차례 → 서버 목록 차례) */
export function railOrder<T extends RailChat>(
  chats: readonly T[],
  by: RailBy,
  hubs: readonly Pick<Hub, 'id' | 'name'>[],
  first: string | null = null,
): T[] {
  return railGroups(chats, by, hubs, first).flatMap((g) => g.rows);
}

/** 찾기 칸의 글로 거른다 (이름 · 마지막 한 줄, 대소문자 무시). 비면 그대로 */
export function railFind<T extends RailChat>(chats: readonly T[], text: string): T[] {
  const q = text.trim().toLowerCase();
  if (!q) return [...chats];
  return chats.filter((c) => `${c.title} ${c.last?.text ?? ''}`.toLowerCase().includes(q));
}
