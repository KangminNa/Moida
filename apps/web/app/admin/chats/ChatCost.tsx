'use client';

import { useAdminValue } from '../../_account/team';
import { api } from '../../_lib/client-api';
import { USAGE_TOPICS } from '../../_task/live';
import type { ChatCost as Cost } from '../../_task/types';
import { costLine } from '../ai/cost';

// 대화 머리의 비용 (2026-12-01): 토큰 옆에 이 대화의 일이 쓴 비용. API 키는 실제 비용 추정, 구독은 참고값.
// 회차마다의 비용은 글자 위에 올리면 보인다. 실행 사용량이 없으면 아무것도 그리지 않는다
export function ChatCost({ chatId }: { chatId: string }) {
  const cost = useAdminValue(
    `chat-cost:${chatId}`,
    () => api<Cost>('GET', `/api/usage/chats/${chatId}`),
    USAGE_TOPICS,
  );
  const data = cost.data;
  if (!data || data.runs === 0) return null;
  const turns = data.turns.map((t) => `${t.turn}회차 ${costLine(t)}`).join('\n');
  return (
    <small className="chat-tokens" title={turns || '이 대화의 일이 쓴 비용'}>
      비용 {costLine(data)}
    </small>
  );
}
