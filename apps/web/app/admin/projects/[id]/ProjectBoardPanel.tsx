'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type CSSProperties, useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useLiveValue } from '../../../_lib/use-live';
import { when } from '../../../_task/labels';
import type { BrowserSiteList } from '../../../_task/types';
import { Icon } from '../../../_ui/Icon';
import { ITEM_KIND_LABELS, ROOM_KIND_LABELS } from '../../../_workshop/labels';
import { useRoomBoard } from '../../../_workshop/live';
import type { BoardRoom, Room } from '../../../_workshop/types';
import { ROOMS_HREF } from '../../menu';
import { type CreateRoomBody, RoomForm } from '../../rooms/RoomForm';
import '../../../_workshop/work.css';

// 프로젝트 판 (콘솔 K1, docs/작업장.md 19장): 흐름 순서(자료 → 디자인 → 코드)의 레인마다 작업 카드,
// 위에는 레인 사이의 넘김 수. 레인의 "+"는 그 종류의 작업을 이 프로젝트에 만든다. 판은 workshop이 읽는다 (api/rooms/board)
export function ProjectBoardPanel({
  projectId,
  hasRepo,
  open,
}: {
  projectId: string;
  /** 저장소가 이어진 프로젝트인가 (코드 작업은 그런 프로젝트에만) */
  hasRepo: boolean;
  /** 보관하지 않은 프로젝트인가 (보관했으면 만들지 않는다) */
  open: boolean;
}) {
  const router = useRouter();
  const board = useRoomBoard(projectId);
  const save = useAction();
  const [making, setMaking] = useState<Room['kind'] | null>(null);
  // 서버 브라우저가 꺼져 있으면 패키지 경로가 없다 (404): 사이트 고르기 없이 만든다
  const sites = useLiveValue(
    'browser-sites',
    () => api<BrowserSiteList>('GET', '/api/p/browser-tabs/sites'),
    ['plugin.browser_tabs.*', 'platform.plugin.changed'],
  );
  const b = board.data;

  async function create(body: CreateRoomBody): Promise<boolean> {
    const made = await save.run('create', () => api<Room>('POST', '/api/rooms', body), {
      done: '작업 만듦',
      reload: board.reload,
    });
    if (!made?.ok) return false;
    setMaking(null);
    router.push(`${ROOMS_HREF}/${made.data.id}`);
    return true;
  }

  const canMake = (kind: Room['kind']) => open && kind !== 'blog' && (kind !== 'code' || hasRepo);

  return (
    <section className="stack" aria-label="프로젝트 작업공간">
      {board.error && <p className="error">{board.error}</p>}
      {b && b.flow.length > 0 && (
        <ul className="board-flow" aria-label="넘김">
          {b.flow.map((f) => (
            <li key={`${f.fromKind}-${f.toKind}`} className="pill">
              {ROOM_KIND_LABELS[f.fromKind]} → {ROOM_KIND_LABELS[f.toKind]} {f.count}
            </li>
          ))}
        </ul>
      )}
      {making && (
        <RoomForm
          kind={making}
          fixedProjectId={projectId}
          projects={[]}
          sites={(sites.data?.sites ?? []).map((x) => ({ id: x.id, name: x.name }))}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={create}
          onClose={() => {
            save.clear();
            setMaking(null);
          }}
        />
      )}
      {b === null ? (
        !board.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <div className="board-lanes" style={{ '--lanes': b.lanes.length } as CSSProperties}>
          {b.lanes.map((lane) => (
            <section
              key={lane.kind}
              className="board-lane"
              aria-label={ROOM_KIND_LABELS[lane.kind]}
            >
              <header className="row">
                <b>{ROOM_KIND_LABELS[lane.kind]}</b>
                <small>{lane.rooms.length}</small>
                {canMake(lane.kind) && !making && (
                  <button
                    type="button"
                    className="ghost small"
                    aria-label={`${ROOM_KIND_LABELS[lane.kind]} 작업 만들기`}
                    onClick={() => setMaking(lane.kind)}
                  >
                    <Icon name="plus" />
                  </button>
                )}
              </header>
              {lane.rooms.length === 0 ? (
                <p className="rows-empty">작업 없음</p>
              ) : (
                <ul className="board-cards">
                  {lane.rooms.map((r) => (
                    <BoardCard key={r.id} room={r} />
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

/** 작업공간의 작업 카드: 이름 · 마지막 버전 · 받은 넘김 */
function BoardCard({ room }: { room: BoardRoom }) {
  const last = room.last
    ? `v${room.last.n} · ${ITEM_KIND_LABELS[room.last.itemKind]} · ${when(room.last.at)}`
    : `버전 없음 · ${when(room.updatedAt)}`;
  return (
    <li>
      <Link className="room-card" href={`${ROOMS_HREF}/${room.id}`}>
        <b>{room.name}</b>
        <small>{last}</small>
        {room.handoffsIn > 0 && <small>받은 것 {room.handoffsIn}</small>}
      </Link>
    </li>
  );
}
