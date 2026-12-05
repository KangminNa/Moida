'use client';

import Link from 'next/link';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { REQUEST_STATE_LABELS } from './labels';
import { useBoard, useRoomRequests } from './live';
import { RequestDecideForm } from './RequestDecideForm';
import { RequestForm } from './RequestForm';
import type { RoomRequest } from './types';

const CONFLICT = '이미 정한 요청이에요. 최신 내용을 다시 읽었어요';

// 작업의 요청 (docs/작업장.md 14.2 W3b). 회원(요청 권한 이상)은 요청하고 기다리는 것을 거두고,
// 관리자(live)는 메모와 함께 승인 · 반려한다. 승인하면 이 작업에 묶인 Moda 에이전트 대화가 열린다 (작업장 범위: 보관함 · 나에 대한 기록 없이)
export function RequestsPanel({
  roomId,
  live,
  canAsk,
}: {
  roomId: string;
  /** 관리자 콘솔 (변경 신호 · 정하기) */
  live: boolean;
  /** 회원이 요청할 수 있는가 (요청 권한 이상) */
  canAsk: boolean;
}) {
  const list = useRoomRequests(roomId, live);
  const board = useBoard(roomId, live);
  const ask = useAction();
  const change = useAction();
  const targets = (board.data?.items ?? []).flatMap((i) =>
    i.versions[0] ? [{ title: i.title, versionId: i.versions[0].id }] : [],
  );
  const titleOf = new Map(
    (board.data?.items ?? []).flatMap((i) => i.versions.map((v) => [v.id, `${i.title} v${v.n}`])),
  );

  function submit(req: { body: string; itemVersionId: string | null }) {
    void ask.run(
      'ask',
      () =>
        api('POST', `/api/rooms/${roomId}/requests`, { requestId: crypto.randomUUID(), ...req }),
      { done: '요청 보냄', reload: list.reload },
    );
  }

  function withdraw(r: RoomRequest) {
    if (!window.confirm('이 요청을 거둘까요? 거둔 요청은 다시 살리지 못해요')) return;
    void change.run(
      r.id,
      () => api('POST', `/api/room-requests/${r.id}/withdraw`, { version: r.version }),
      { done: '요청 거둠', reload: list.reload, conflict: CONFLICT },
    );
  }

  function decide(r: RoomRequest, approve: boolean, note: string) {
    void change.run(
      r.id,
      () =>
        api('POST', `/api/room-requests/${r.id}/${approve ? 'approve' : 'reject'}`, {
          version: r.version,
          note: note === '' ? undefined : note,
        }),
      { done: approve ? '요청 승인' : '요청 반려', reload: list.reload, conflict: CONFLICT },
    );
  }

  return (
    <div className="stack">
      {canAsk && (
        <RequestForm
          key={ask.done ?? 'ask'}
          targets={targets}
          busy={ask.busy !== null}
          saved={ask.done === 'ask'}
          problem={ask.problem}
          onSubmit={submit}
        />
      )}
      {change.problem && <p className="error">{change.problem}</p>}
      {list.error && <p className="error">{list.error}</p>}
      {list.data === null ? (
        !list.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.data.items.length === 0 ? (
        <p className="rows-empty">요청 없음</p>
      ) : (
        <ul className="list" aria-label="요청">
          {list.data.items.map((r) => (
            <li key={r.id} className="list-cell">
              <div className="item-main">
                <span className="pre-wrap">{r.body}</span>
                <small>
                  {live && `${r.memberEmail ?? '탈퇴한 회원'} · `}
                  {REQUEST_STATE_LABELS[r.state]} · {when(r.createdAt)}
                  {r.itemVersionId && ` · 대상 ${titleOf.get(r.itemVersionId) ?? '결과물'}`}
                </small>
                {r.note && <p className="note">관리자 메모: {r.note}</p>}
                {live && r.chatId && <Link href={`/admin/chats/${r.chatId}`}>대화 열기</Link>}
              </div>
              {r.state === 'pending' &&
                (live ? (
                  <RequestDecideForm
                    busy={change.busy !== null}
                    onDecide={(approve, note) => decide(r, approve, note)}
                  />
                ) : (
                  <button
                    type="button"
                    className="ghost"
                    disabled={change.busy !== null}
                    onClick={() => withdraw(r)}
                  >
                    거두기
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
