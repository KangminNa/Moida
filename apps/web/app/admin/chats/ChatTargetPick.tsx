'use client';

import { useHubs } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { Chat } from '../../_task/types';

/**
 * 일할 컴퓨터 (T3 2026-12-18, docs/허브.md 5b장): 이 대화를 이 서버에서 할지, 연결된 컴퓨터 하나에서 할지.
 * 고르면 Moda의 hub_run이 그 컴퓨터를 기본으로 쓰고 다른 컴퓨터는 서버가 거절한다. 연결된 컴퓨터가 없으면 보이지 않는다
 */
export function ChatTargetPick({
  chat,
  onChanged,
}: {
  chat: Pick<Chat, 'id' | 'version' | 'targetHubId'>;
  onChanged: () => unknown;
}) {
  const acting = useAction();
  const hubs = useHubs().data?.hubs ?? [];
  if (hubs.length === 0 && chat.targetHubId === null) return null;
  const known = hubs.some((h) => h.id === chat.targetHubId);
  const pick = (target: string) =>
    acting.run(
      'target',
      () => api('PATCH', `/api/chats/${chat.id}`, { version: chat.version, target }),
      {
        done: target === 'server' ? '이 서버에서 해요' : '고른 컴퓨터에서 해요',
        reload: onChanged,
        conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요',
      },
    );
  return (
    <>
      <select
        className="input small"
        aria-label="일할 컴퓨터"
        title="화면 · 브라우저 · 파일 일을 할 곳"
        value={chat.targetHubId ?? 'server'}
        disabled={acting.busy !== null}
        onChange={(e) => pick(e.target.value)}
      >
        <option value="server">이 서버</option>
        {hubs.map((h) => (
          <option key={h.id} value={h.id}>
            {h.online ? h.name : `${h.name} · 꺼짐`}
          </option>
        ))}
        {chat.targetHubId && !known && <option value={chat.targetHubId}>없는 컴퓨터</option>}
      </select>
      {acting.problem && <small className="error">{acting.problem}</small>}
    </>
  );
}
