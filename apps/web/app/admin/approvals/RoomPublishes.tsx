'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { usePendingPublishes, useRooms } from '../../_workshop/live';
import { PublishDecideForm } from '../../_workshop/PublishDecideForm';
import { PublishLine } from '../../_workshop/PublishPanel';
import type { Publish } from '../../_workshop/types';
import { ROOMS_HREF } from '../menu';

const CONFLICT = '이미 정한 계획이에요. 최신 내용을 다시 읽었어요';

// 승인 메뉴의 발행 계획 (docs/작업장.md 15.3 W4c): 작업장의 글 · 카드뉴스 버전을 구독 메일 흐름 하나에 보낼 계획.
// 관리자가 흐름을 골라 승인하면 그 흐름을 구독한 사람에게 한 번 간다 (원칙 7). 데이터 · 결정은 workshop의 길(api/publishes)
export function RoomPublishes() {
  const pending = usePendingPublishes();
  const rooms = useRooms();
  const act = useAction();
  const roomName = new Map((rooms.data?.items ?? []).map((r) => [r.id, r.name]));

  function decide(p: Publish, approve: boolean, place: string | null, note: string) {
    void act.run(
      p.id,
      () =>
        api('POST', `/api/publishes/${p.id}/${approve ? 'approve' : 'reject'}`, {
          version: p.version,
          place: approve ? place : undefined,
          note: note === '' ? undefined : note,
        }),
      { done: approve ? '승인하고 보냄' : '계획 버림', reload: pending.reload, conflict: CONFLICT },
    );
  }

  if (pending.data === null)
    return pending.error ? (
      <p className="error">{pending.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (pending.data.items.length === 0) return <p className="rows-empty">발행 계획 없음</p>;

  return (
    <div className="stack">
      {act.problem && <p className="error">{act.problem}</p>}
      <ul className="list" aria-label="발행 계획">
        {pending.data.items.map((p) => (
          <li key={p.id} className="list-cell">
            <PublishLine publish={p} title={roomName.get(p.roomId) ?? '작업'} />
            <Link href={`${ROOMS_HREF}/${p.roomId}?tab=publish`}>작업에서 보기</Link>
            <PublishDecideForm
              busy={act.busy !== null}
              aimed={p.place ?? null}
              onDecide={(approve, place, note) => decide(p, approve, place, note)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
