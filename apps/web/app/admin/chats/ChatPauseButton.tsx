'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { ChatDetail } from '../../_task/types';

/**
 * 중간에 멈추기 · 이어서 하기 (2026-12-09): 멈추면 도는 일이 서고 그 대화의 일은 돌지 않는다. 일과 승인은 그대로 남는다.
 * 요청 시간은 멈춘 동안에도 흘러, 지나면 서버가 가장 나은 회차로 정리한다
 */
export function ChatPauseButton({
  detail,
  onChanged,
}: {
  detail: ChatDetail;
  onChanged: () => unknown;
}) {
  const acting = useAction();
  const { pausedAt } = detail;
  const { id: chatId, version } = detail.chat;
  if (!pausedAt && detail.state !== 'working') return null;
  const path = pausedAt ? 'resume' : 'pause';
  const run = () =>
    acting.run(path, () => api('POST', `/api/chats/${chatId}/${path}`, { version }), {
      done: pausedAt ? '이어서 해요' : '잠깐 멈췄어요',
      reload: onChanged,
      conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요',
    });
  return (
    <>
      <button type="button" className="ghost small" disabled={acting.busy !== null} onClick={run}>
        {acting.busy ? '바꾸는 중' : pausedAt ? '이어서 하기' : '잠깐 멈추기'}
      </button>
      {acting.problem && <small className="error">{acting.problem}</small>}
    </>
  );
}
