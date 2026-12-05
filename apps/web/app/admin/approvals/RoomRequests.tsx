'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { usePendingRequests, useRooms } from '../../_workshop/live';
import { RequestDecideForm } from '../../_workshop/RequestDecideForm';
import type { RoomRequest } from '../../_workshop/types';
import { ROOMS_HREF } from '../menu';

const CONFLICT = '이미 정한 요청이에요. 최신 내용을 다시 읽었어요';

// 승인 메뉴의 작업장 요청 (docs/작업장.md 14.2 W3b): 요청 권한이 있는 회원이 작업에 남긴 요청.
// 승인하면 그 작업에 묶인 Moda 에이전트 대화가 열린다 (작업장 범위). 데이터 · 결정은 workshop의 길(api/room-requests)
export function RoomRequests() {
  const pending = usePendingRequests();
  const rooms = useRooms();
  const act = useAction();
  const roomName = new Map((rooms.data?.items ?? []).map((r) => [r.id, r.name]));

  function decide(r: RoomRequest, approve: boolean, note: string) {
    void act.run(
      r.id,
      () =>
        api('POST', `/api/room-requests/${r.id}/${approve ? 'approve' : 'reject'}`, {
          version: r.version,
          note: note === '' ? undefined : note,
        }),
      { done: approve ? '요청 승인' : '요청 반려', reload: pending.reload, conflict: CONFLICT },
    );
  }

  if (pending.data === null)
    return pending.error ? (
      <p className="error">{pending.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (pending.data.items.length === 0) return <p className="rows-empty">작업장 요청 없음</p>;

  return (
    <div className="stack">
      {act.problem && <p className="error">{act.problem}</p>}
      <ul className="list" aria-label="작업장 요청">
        {pending.data.items.map((r) => (
          <li key={r.id} className="list-cell">
            <div className="item-main">
              <span className="pre-wrap">{r.body}</span>
              <small>
                {r.memberEmail ?? '탈퇴한 회원'} ·{' '}
                <Link href={`${ROOMS_HREF}/${r.roomId}?tab=requests`}>
                  {roomName.get(r.roomId) ?? '작업'}
                </Link>{' '}
                · {when(r.createdAt)}
              </small>
            </div>
            <RequestDecideForm
              busy={act.busy !== null}
              onDecide={(approve, note) => decide(r, approve, note)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
