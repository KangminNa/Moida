import type { ChatNews } from '../../_task/types';
import type { RefChoice } from './ChatRefs';

/** 일하는 중에 보낸 말의 상태 (이어서 말하기, docs/허브.md 5g-2장). done이면 초록 점 */
export type SayState = { label: string; done: boolean };

type SayData = { hear?: string; says?: number[]; refs?: RefChoice[] } | null;

/** 덧붙인 말과 함께 보낸 사진 */
export const sentWith = (said: Pick<ChatNews, 'data'>): readonly RefChoice[] =>
  (said.data as SayData)?.refs ?? [];

/**
 * appended 소식 하나를 AI가 읽었나: heard 소식이 그 번호를 적었으면 그대로, 아니면 도는 동안 기다리는 중.
 * 회차가 끝났는데 남은 것은 지시문에 처음부터 실렸거나 새 회차의 기록으로 넘어간 것이라 읽은 것으로 본다.
 * 도중에 듣지 못하는 AI(data 없음)는 따로 답한다. 끝난 회차에는 답이 이미 있어 적지 않는다
 */
export function sayStateOf(
  said: Pick<ChatNews, 'n' | 'data'>,
  news: readonly Pick<ChatNews, 'kind' | 'data'>[],
  ended: boolean,
): SayState | null {
  const hear = (said.data as SayData)?.hear;
  if (!hear) return ended ? null : { label: '따로 답해요', done: false };
  const heard = news.find((n) => n.kind === 'heard' && (n.data as SayData)?.says?.includes(said.n));
  const told = (heard?.data as SayData)?.hear;
  if (told === 'left') return { label: '따로 답해요', done: false };
  if (told === 'read' || ended) return { label: '읽었어요', done: true };
  return {
    label: hear === 'start' ? '시작하면 함께 읽어요' : '지금 단계가 끝나면 읽어요',
    done: false,
  };
}
