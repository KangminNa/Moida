import type { ChatTurn } from '../../_task/types';
import { ModaFace, type ModaMood } from '../../_ui/ModaFace';

/** 일하는 중인 회차의 상태 */
const OPEN = ['queued', 'running', 'waiting'];

/** 회차의 상태 → 얼굴 (2026-12-07): 실패 → 막힘, 승인을 기다림 → 빈 점, 도는 중 → 뛰는 점 */
function moodOf(t: Pick<ChatTurn, 'status' | 'approvalIds'>): ModaMood {
  if (t.status === 'failed') return 'fail';
  if (t.status === 'waiting' && t.approvalIds.length > 0) return 'wait';
  return OPEN.includes(t.status) ? 'work' : 'idle';
}

// 답 말풍선의 머리: Moda 얼굴(O.D) · 이름 · 덧붙인 말 (대화 화면 ChatTurns)
export function ModaHead({
  turn,
  mood,
  name,
  tail,
}: {
  /** 얼굴을 회차 상태로 정할 때 */
  turn?: Pick<ChatTurn, 'status' | 'approvalIds'>;
  /** 얼굴을 바로 정할 때 (turn보다 먼저) */
  mood?: ModaMood;
  name: string | null;
  tail: string;
}) {
  return (
    <span className="bubble-meta moda">
      <ModaFace size={24} mood={mood ?? (turn ? moodOf(turn) : 'idle')} />
      {name ?? '에이전트'}
      {tail}
    </span>
  );
}
