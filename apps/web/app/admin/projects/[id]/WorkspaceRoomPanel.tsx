'use client';

import Link from 'next/link';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { actionLabel, when } from '../../../_task/labels';
import type { RoomActivity } from '../../../_task/types';
import { ITEM_KIND_LABELS, ROOM_KIND_LABELS } from '../../../_workshop/labels';
import { useBoard } from '../../../_workshop/live';
import type { BoardRoom } from '../../../_workshop/types';
import { CHAT_HREF, ROOMS_HREF } from '../../menu';
import { workspaceState } from './workspace-state';

/** 결과 칸에 보이는 결과물 수 (새것부터) */
const SHOWN = 3;

// 작업공간의 오른쪽: 고른 작업 하나의 지금 · 계획 · 결과 · 동작 (콘솔 K2a, docs/작업장.md 19.4).
// 지금은 task의 activity, 결과는 workshop의 판(api/rooms/:id/board). 승인 · 반려는 이 자리에서 한다
export function WorkspaceRoomPanel({
  room,
  activity,
}: {
  room: BoardRoom;
  activity: RoomActivity | null;
}) {
  const board = useBoard(room.id, true);
  const deciding = useAction();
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
          <ul className="ws-items">
            {items.map((item) => {
              const last = item.versions[0];
              const open = item.suggestions.length;
              return (
                <li key={item.id}>
                  <Link href={`${ROOMS_HREF}/${room.id}?item=${item.id}`}>
                    {last?.mime?.startsWith('image/') && (
                      // biome-ignore lint/performance/noImgElement: 로그인 쿠키로 받는 버전 파일이라 Next의 이미지 최적화를 거치지 않는다
                      <img src={`/api/room-versions/${last.id}/file`} alt="" />
                    )}
                    <b className="clamp-1">{item.title}</b>
                    <small>
                      {[
                        ITEM_KIND_LABELS[item.kind],
                        last ? `v${last.n}` : '버전 없음',
                        last ? when(last.createdAt) : null,
                        open > 0 ? `열린 제안 ${open}` : null,
                        last?.review?.verdict ? `검토 ${last.review.verdict}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </Link>
                  {last?.link && (
                    <a
                      className="ghost small"
                      href={last.link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {last.link.kind === 'pull_request' ? 'PR 열기' : '링크 열기'}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {activity && activity.approvals.length > 0 && (
        <div className="stack ws-approvals">
          <small className="label-mono">기다리는 승인</small>
          {activity.approvals.map((a) => (
            <div key={a.id} className="ws-approval">
              <div>
                <b>{actionLabel(a.action)}</b>
                {a.note && <p className="note">{a.note}</p>}
              </div>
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
            </div>
          ))}
        </div>
      )}
      {deciding.problem && <p className="error">{deciding.problem}</p>}

      <footer className="row ws-actions">
        <Link className="small" href={`${CHAT_HREF}?room=${room.id}`}>
          수정 요청
        </Link>
        <Link className="small" href={`${ROOMS_HREF}/${room.id}?tab=handoffs`}>
          다른 작업으로 넘기기
        </Link>
      </footer>
    </section>
  );
}
