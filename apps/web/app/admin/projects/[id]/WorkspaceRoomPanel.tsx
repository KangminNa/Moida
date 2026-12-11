'use client';

import Link from 'next/link';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { actionLabel, when } from '../../../_task/labels';
import type { RoomActivity } from '../../../_task/types';
import { APPLY_COPY_CONFIRM, ROOM_KIND_LABELS } from '../../../_workshop/labels';
import { useBoard } from '../../../_workshop/live';
import type { BoardRoom, Item, ItemBoard, Suggestion } from '../../../_workshop/types';
import { APPROVALS_HREF, CHAT_HREF, ROOMS_HREF } from '../../menu';
import type { WorkspaceHandoffBody } from './WorkspaceHandoffForm';
import { WorkspaceItems } from './WorkspaceItems';
import { workspaceState } from './workspace-state';

/** 결과 칸에 보이는 결과물 수 (새것부터) */
const SHOWN = 3;
/** 결과 카드는 항목을 골라야 해서 이 자리에서 정하지 않는다 (승인 화면에서, 2026-12-11) */
const CARD = 'task.chat.result';

// 작업공간의 오른쪽: 고른 작업 하나의 지금 · 계획 · 결과 · 동작 (콘솔 K2a, docs/작업장.md 19.4).
// 지금은 task의 activity, 결과는 workshop의 판(api/rooms/:id/board). 승인 · 반려는 이 자리에서 한다
export function WorkspaceRoomPanel({
  room,
  activity,
  targets,
}: {
  room: BoardRoom;
  activity: RoomActivity | null;
  /** 넘길 수 있는 작업 (같은 프로젝트의 다른 작업) */
  targets: readonly BoardRoom[];
}) {
  const board = useBoard(room.id, true);
  const deciding = useAction();
  const applying = useAction();
  const state = workspaceState(room, activity);
  const items = board.data?.items.slice(0, SHOWN) ?? null;

  function decide(a: RoomActivity['approvals'][number], decision: 'approve' | 'reject') {
    if (decision === 'reject' && !window.confirm(`${actionLabel(a.action)}을(를) 반려할까요?`))
      return;
    void deciding.run(
      `${decision}:${a.id}`,
      () => api('POST', `/api/approvals/${a.id}/decide`, { version: a.version, decision }),
      {
        done: decision === 'approve' ? '승인했어요' : '반려했어요',
        conflict: '그사이 승인이 바뀌었어요. 다시 읽었어요',
      },
    );
  }

  /** 마지막 버전을 같은 프로젝트의 다른 작업으로 (K2b) */
  async function hand(body: WorkspaceHandoffBody): Promise<boolean> {
    const target = targets.find((r) => r.id === body.toRoomId);
    const res = await applying.run(
      `hand:${body.itemVersionId}`,
      () => api('POST', `/api/rooms/${room.id}/handoffs`, body),
      { done: `${target?.name ?? '작업'}에 넘김` },
    );
    return Boolean(res?.ok);
  }

  /** 제안 모두 받기 (K2b): 원래 글이 그대로일 때만 서버가 새 버전으로. 아니면 편집기에서 문단마다 */
  function accept(suggestion: Suggestion) {
    if (!window.confirm('제안 글 전체를 새 버전으로 받을까요? 지난 버전은 그대로 남아요')) return;
    void applying.run(
      `accept:${suggestion.id}`,
      () =>
        api<Item>('POST', `/api/room-suggestions/${suggestion.id}/accept`, {
          version: suggestion.version,
        }),
      { done: '제안을 새 버전으로 받음', reload: board.reload },
    );
  }

  /** AI 제안을 본 파일로 (K2c): Penpot 결과물에 적용하지 않은 사본이 있을 때 */
  function applyCopy(item: ItemBoard['items'][number]) {
    if (!window.confirm(APPLY_COPY_CONFIRM)) return;
    void applying.run(
      `apply:${item.id}`,
      () =>
        api<Item>('POST', `/api/room-items/${item.id}/penpot/apply`, {
          requestId: crypto.randomUUID(),
          version: item.version,
        }),
      { done: 'AI 제안을 본 파일로 적용', reload: board.reload },
    );
  }

  return (
    <section className="panel stack ws-detail" aria-label={`${room.name} 자세히`}>
      <header className="row ws-detail-head">
        <span className={`ws-dot is-${state.key}`} aria-hidden />
        <b>{room.name}</b>
        <small>{ROOM_KIND_LABELS[room.kind]}</small>
        <span className={`pill ws-state is-${state.key}`}>{state.label}</span>
        <Link className="ghost small" href={`${ROOMS_HREF}/${room.id}`}>
          작업 열기
        </Link>
      </header>

      {activity ? (
        <div className="ws-now">
          <small className="label-mono">지금</small>
          <p>{activity.now?.text ?? activity.title}</p>
          <small>
            {[
              activity.agent ? (activity.agent.lead ? 'Moda 에이전트' : activity.agent.name) : null,
              when(activity.now?.at ?? activity.updatedAt),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </div>
      ) : (
        <p className="note">도는 일 없음</p>
      )}

      {activity?.plan && (
        <div className="stack ws-plan">
          <small className="label-mono">
            계획
            {activity.plan.subTotal > 0 &&
              ` · 하위 작업 ${activity.plan.subDone}/${activity.plan.subTotal} 끝남`}
          </small>
          {activity.plan.steps.length > 0 && (
            <ol>
              {activity.plan.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          )}
        </div>
      )}

      <div className="stack">
        <small className="label-mono">결과</small>
        {board.error && <p className="error">{board.error}</p>}
        {items === null ? (
          !board.error && <p className="label-mono loading">불러오는 중…</p>
        ) : items.length === 0 ? (
          <p className="rows-empty">결과물 없음</p>
        ) : (
          <WorkspaceItems
            roomId={room.id}
            items={items}
            targets={targets}
            busy={applying.busy !== null}
            onHand={hand}
            onAccept={accept}
            onApply={applyCopy}
          />
        )}
      </div>

      {activity && activity.approvals.length > 0 && (
        <div className="stack ws-approvals">
          <small className="label-mono">기다리는 승인</small>
          {activity.approvals.map((a) => (
            <div key={a.id} className="ws-approval">
              <div>
                {/* 무엇을 승인하는지는 승인 화면에서 본다 (PR diff · 카드 항목) */}
                <Link href={`${APPROVALS_HREF}/${a.id}`}>
                  <b>{actionLabel(a.action)}</b>
                </Link>
                {a.note && <p className="note">{a.note}</p>}
              </div>
              {a.action === CARD ? (
                <Link className="cta small" href={`${APPROVALS_HREF}/${a.id}`}>
                  골라서 승인
                </Link>
              ) : (
                <div className="row">
                  <button
                    type="button"
                    className="cta small"
                    disabled={deciding.busy !== null}
                    onClick={() => decide(a, 'approve')}
                  >
                    승인
                  </button>
                  <button
                    type="button"
                    className="small"
                    disabled={deciding.busy !== null}
                    onClick={() => decide(a, 'reject')}
                  >
                    반려
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {deciding.problem && <p className="error">{deciding.problem}</p>}
      {applying.problem && <p className="error">{applying.problem}</p>}

      <footer className="row ws-actions">
        <Link className="small" href={`${CHAT_HREF}?room=${room.id}`}>
          수정 요청
        </Link>
        <Link className="small" href={`${ROOMS_HREF}/${room.id}?tab=handoffs`}>
          넘김 기록
        </Link>
      </footer>
    </section>
  );
}
