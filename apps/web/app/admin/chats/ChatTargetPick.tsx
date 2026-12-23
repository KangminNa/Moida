'use client';

import { useTeam } from '../../_account/team';
import { useHubs } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { Chat } from '../../_task/types';

/**
 * 일할 컴퓨터 (T3 2026-12-18, docs/허브.md 5b장): 이 대화를 이 서버에서 할지, 연결된 컴퓨터 하나에서 할지.
 * 고르면 Moda의 hub_run이 그 컴퓨터를 기본으로 쓰고 다른 컴퓨터는 서버가 거절한다. 연결된 컴퓨터가 없으면 보이지 않는다.
 * 그 컴퓨터의 Moida 앱에 Moda가 있으면 대화도 그 컴퓨터에서 한다 (M2). 꺼져 있으면 서버로 옮길 수 있다
 */
export function ChatTargetPick({
  chat,
  moda = null,
  onChanged,
}: {
  chat: Pick<Chat, 'id' | 'version' | 'targetHubId'>;
  /** 대상 컴퓨터의 Moda (M2): off면 일이 기다린다. 서버로 옮기기를 보인다 */
  moda?: 'on' | 'off' | null;
  onChanged: () => unknown;
}) {
  const acting = useAction();
  const team = useTeam();
  // 자기 컴퓨터에서만 (O5a): 남의 컴퓨터는 고를 수 없다
  const hubs = (useHubs().data?.hubs ?? []).filter((h) => team.mine(h.ownerId));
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
        className="pick"
        aria-label="일할 컴퓨터"
        title="화면 · 브라우저 · 파일 일을 할 곳"
        value={chat.targetHubId ?? 'server'}
        disabled={acting.busy !== null}
        onChange={(e) => pick(e.target.value)}
      >
        {team.admin && <option value="server">이 서버</option>}
        {hubs.map((h) => (
          <option key={h.id} value={h.id}>
            {h.online ? h.name : `${h.name} · 꺼짐`}
          </option>
        ))}
        {chat.targetHubId && !known && <option value={chat.targetHubId}>없는 컴퓨터</option>}
      </select>
      {moda === 'off' && chat.targetHubId && (
        <>
          <small className="note">
            {hubs.find((h) => h.id === chat.targetHubId)?.name ?? '컴퓨터'}의 Moda가 꺼져 있어요
            {!team.admin && '. Moida 앱을 켜고 내 Claude 로그인을 넣으면 시작해요'}
          </small>
          {team.admin && (
            <button
              type="button"
              className="ghost"
              title="기다리는 일을 이 서버의 Moda로 옮겨요"
              disabled={acting.busy !== null}
              onClick={() => pick('server')}
            >
              서버로 옮기기
            </button>
          )}
        </>
      )}
      {acting.problem && <small className="error">{acting.problem}</small>}
    </>
  );
}
