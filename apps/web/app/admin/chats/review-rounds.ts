import type { ChatTurn } from '../../_task/types';

/** 일하는 중인 회차의 상태 */
const OPEN = ['queued', 'running', 'waiting'];

/** 사람이 보낸 회차 하나와 그 뒤에 검토 루프가 스스로 연 고치는 회차들 */
export type TurnGroup = {
  /** 사람이 보낸 회차 (말풍선 · 참조 · 받을 것) */
  head: ChatTurn;
  /** 검토 루프가 연 고치는 회차 (차례대로) */
  rounds: ChatTurn[];
  /** 보이는 회차: 답 · 결과물 · 승인은 이것만 보인다 (마지막 회차, 루프가 끝나 고른 회차가 있으면 그것) */
  last: ChatTurn;
};

// 검토 루프는 사람에게 묻는 것이 아니다 (2026-12-08, 사용자 "루프 세번은 나한테 뭘 주는게 아니라 너희가 생각하고 최종적으로 3번째에 줘야하는 루틴").
// 기계 검사 · 검토 점수 · Moda 판단으로 서버가 다시 맡긴 회차(fixBy qa · review · accept)는 대화에서 사람이 보낸 회차 아래로 접고,
// 답 · 결과물은 마지막 회차의 것만 보인다. 승인 뒤 이어서(setting)는 사람의 승인이 연 회차라 따로 둔다
export function isRound(t: Pick<ChatTurn, 'fix' | 'fixBy'>): boolean {
  return t.fix && t.fixBy !== 'setting';
}

/**
 * best: 마지막 묶음에서 루프가 고른 회차 (결과 카드의 gate.best, 처음 회차가 0). 여러 회차를 돌고 끝나면
 * 서버가 가장 나은 회차를 카드에 싣는다 (2026-12-08 "3번 비교하여 그 중 나은 결론만") — 대화도 그 회차의 답을 보인다
 */
export function groupRounds(turns: readonly ChatTurn[], best: number | null = null): TurnGroup[] {
  const groups: TurnGroup[] = [];
  for (const t of turns) {
    const open = groups.at(-1);
    if (open && isRound(t)) {
      open.rounds.push(t);
      open.last = t;
    } else groups.push({ head: t, rounds: [], last: t });
  }
  const tail = groups.at(-1);
  if (tail && best !== null && tail.rounds.length > 0 && !looping(tail)) {
    const chosen = [tail.head, ...tail.rounds][best];
    if (chosen) tail.last = chosen;
  }
  return groups;
}

/** 루프가 아직 도는가: 마지막 회차를 검토하는 중이거나, 고치는 회차가 아직 일하는 중 */
export function looping(g: TurnGroup): boolean {
  return g.last.checking || (g.rounds.length > 0 && OPEN.includes(g.last.status));
}
