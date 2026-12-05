'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { useProjects } from '../../_task/live';
import { ROOM_KIND_LABELS } from '../../_workshop/labels';
import { useRooms } from '../../_workshop/live';
import type { Room } from '../../_workshop/types';
import { ROOMS_HREF } from '../menu';
import { type CreateRoomBody, RoomForm } from './RoomForm';

// 작업 목록 (docs/작업장.md 12.8): 독 › 내 작업 › 작업. 줄을 누르면 작업 하나(결과물 · 참여).
// 보관한 작업은 아래에 따로 둔다
export function RoomsPanel() {
  const router = useRouter();
  const rooms = useRooms();
  const projects = useProjects();
  const save = useAction();
  const [making, setMaking] = useState(false);
  const list = rooms.data?.items ?? null;
  const live = (projects.data?.items ?? []).filter(
    (p) => p.archivedAt === null && p.kind !== 'app',
  );
  const projectName = new Map((projects.data?.items ?? []).map((p) => [p.id, p.name]));

  async function create(body: CreateRoomBody): Promise<boolean> {
    const made = await save.run('create', () => api<Room>('POST', '/api/rooms', body), {
      done: '작업 만듦',
      reload: rooms.reload,
    });
    if (!made?.ok) return false;
    setMaking(false);
    router.push(`${ROOMS_HREF}/${made.data.id}`);
    return true;
  }

  const open = list?.filter((r) => !r.archived) ?? [];
  const archived = list?.filter((r) => r.archived) ?? [];
  const row = (r: Room) => (
    <li key={r.id} className="list-cell app-row">
      <div className="item-main">
        <b>
          {r.name} <span className="pill">{ROOM_KIND_LABELS[r.kind]}</span>
        </b>
        <small>
          {[r.projectId ? projectName.get(r.projectId) : null, r.goal, when(r.updatedAt)]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </div>
      <div className="row">
        <Link className="ghost" href={`${ROOMS_HREF}/${r.id}`}>
          열기
        </Link>
      </div>
    </li>
  );

  return (
    <>
      <header className="page-head">
        <div>
          <h1>작업</h1>
          <p>{list ? `작업 ${open.length}개` : '사람과 에이전트가 결과물을 버전으로 쌓는 곳'}</p>
        </div>
        {!making && (
          <button type="button" className="cta small" onClick={() => setMaking(true)}>
            작업 만들기
          </button>
        )}
      </header>
      {making && (
        <RoomForm
          projects={live}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={create}
          onClose={() => {
            save.clear();
            setMaking(false);
          }}
        />
      )}
      {rooms.error && <p className="error">{rooms.error}</p>}
      {list === null ? (
        !rooms.error && <p className="label-mono loading">불러오는 중…</p>
      ) : open.length === 0 ? (
        <p className="rows-empty">작업 없음</p>
      ) : (
        <ul className="list" aria-label="작업">
          {open.map(row)}
        </ul>
      )}
      {archived.length > 0 && (
        <details className="stack">
          <summary className="note">보관한 작업 {archived.length}개</summary>
          <ul className="list" aria-label="보관한 작업">
            {archived.map(row)}
          </ul>
        </details>
      )}
    </>
  );
}
