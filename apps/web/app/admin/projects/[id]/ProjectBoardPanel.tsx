'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useLiveValue } from '../../../_lib/use-live';
import { when } from '../../../_task/labels';
import { useProjectActivity } from '../../../_task/live';
import type { BrowserSiteList, RoomActivity } from '../../../_task/types';
import { Icon } from '../../../_ui/Icon';
import { ROOM_KIND_LABELS } from '../../../_workshop/labels';
import { useRoomBoard } from '../../../_workshop/live';
import type { BoardRoom, Room } from '../../../_workshop/types';
import { PROJECTS_HREF, ROOMS_HREF } from '../../menu';
import { type CreateRoomBody, RoomForm } from '../../rooms/RoomForm';
import { WorkspaceRoomPanel } from './WorkspaceRoomPanel';
import { workspaceState } from './workspace-state';
import '../../../_workshop/work.css';

// 프로젝트 작업공간 (콘솔 K1 · K2a, docs/작업장.md 19장): 왼쪽은 흐름 순서(자료 → 디자인 → 코드)의 레인마다 작업 줄
// (상태 · 지금 하는 일)과 Moda 칸, 오른쪽은 고른 작업(?room=)의 자세히. 레인의 "+"는 그 종류의 작업을 이 프로젝트에 만든다.
// 작업 · 결과는 workshop(api/rooms/board), 지금 하는 일 · 승인은 task(api/projects/:id/activity)가 읽는다
export function ProjectBoardPanel({
  projectId,
  hasRepo,
  open,
  roomId,
  moda,
}: {
  projectId: string;
  /** 주소의 ?room= (없거나 없는 작업이면 지금 도는 작업, 그것도 없으면 첫 작업) */
  roomId: string | null;
  /** 왼쪽 아래 Moda 칸 */
  moda: ReactNode;
  /** 저장소가 이어진 프로젝트인가 (코드 작업은 그런 프로젝트에만) */
  hasRepo: boolean;
  /** 보관하지 않은 프로젝트인가 (보관했으면 만들지 않는다) */
  open: boolean;
}) {
  const router = useRouter();
  const board = useRoomBoard(projectId);
  const activity = useProjectActivity(projectId);
  const save = useAction();
  const [making, setMaking] = useState<Room['kind'] | null>(null);
  // 서버 브라우저가 꺼져 있으면 패키지 경로가 없다 (404): 사이트 고르기 없이 만든다
  const sites = useLiveValue(
    'browser-sites',
    () => api<BrowserSiteList>('GET', '/api/p/browser-tabs/sites'),
    ['plugin.browser_tabs.*', 'platform.plugin.changed'],
  );
  const b = board.data;
  const live = new Map((activity.data?.rooms ?? []).map((r) => [r.roomId, r]));
  const all = b?.lanes.flatMap((l) => l.rooms) ?? [];
  const picked =
    all.find((r) => r.id === roomId) ?? all.find((r) => live.has(r.id)) ?? all[0] ?? null;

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
        <div className="workspace">
          <aside className="stack ws-list" aria-label="작업">
            {b.lanes.map((lane) => (
              <section key={lane.kind} className="ws-lane" aria-label={ROOM_KIND_LABELS[lane.kind]}>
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
                  <ul className="ws-rows">
                    {lane.rooms.map((r) => (
                      <WorkspaceRow
                        key={r.id}
                        href={`${PROJECTS_HREF}/${projectId}?tab=board&room=${r.id}`}
                        room={r}
                        activity={live.get(r.id) ?? null}
                        picked={r.id === picked?.id}
                      />
                    ))}
                  </ul>
                )}
              </section>
            ))}
            {activity.error && <p className="error">{activity.error}</p>}
            {moda}
          </aside>
          {picked ? (
            <WorkspaceRoomPanel
              key={picked.id}
              room={picked}
              activity={live.get(picked.id) ?? null}
              targets={all.filter((r) => r.id !== picked.id)}
            />
          ) : (
            <p className="rows-empty">작업 없음 · 레인의 + 로 만들기</p>
          )}
        </div>
      )}
    </section>
  );
}

/** 작업공간 왼쪽의 작업 한 줄: 상태 점 · 이름 · 상태 · 지금 하는 일 (누르면 오른쪽이 바뀐다) */
function WorkspaceRow({
  href,
  room,
  activity,
  picked,
}: {
  href: string;
  room: BoardRoom;
  activity: RoomActivity | null;
  picked: boolean;
}) {
  const state = workspaceState(room, activity);
  const now =
    activity?.now?.text ??
    activity?.title ??
    (room.last ? `v${room.last.n} · ${when(room.last.at)}` : '버전 없음');
  return (
    <li>
      <Link
        className={picked ? 'ws-row is-picked' : 'ws-row'}
        href={href}
        replace
        scroll={false}
        aria-current={picked ? 'true' : undefined}
      >
        <span className={`ws-dot is-${state.key}`} aria-hidden />
        <b className="clamp-1">{room.name}</b>
        <span className={`pill ws-state is-${state.key}`}>{state.label}</span>
        <small className="clamp-1">{now}</small>
        {room.handoffsIn > 0 && <small>받은 것 {room.handoffsIn}</small>}
      </Link>
    </li>
  );
}
