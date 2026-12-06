'use client';

import Link from 'next/link';
import { useProjectOverview } from '../../../_task/live';
import { Tick } from '../../../_ui/Tick';
import { useRooms } from '../../../_workshop/live';
import { RoomCard } from '../../../_workshop/RoomCard';
import { ROOMS_HREF } from '../../menu';
import '../../../_workshop/work.css';

// 프로젝트 개요 (docs/작업장.md 17.5, C): 돌고 있음 · 지켜보는 중 · 사람 기다림 세 칸과 자동화 수, 그 아래 작업.
// 일 · 승인 수는 task가 세고(api/projects/:id/overview), 작업은 workshop이라 따로 읽는다 (api/rooms)
export function ProjectOverviewPanel({ projectId, rooms }: { projectId: string; rooms: boolean }) {
  const overview = useProjectOverview(projectId);
  const o = overview.data;
  return (
    <>
      {overview.error && <p className="error">{overview.error}</p>}
      {o === null ? (
        !overview.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <ul className="project-stats" aria-label="개요">
          <li className="panel">
            <small>돌고 있음</small>
            <b>
              <Tick value={o.running} />
            </b>
          </li>
          <li className="panel">
            <small>지켜보는 중</small>
            <b>
              <Tick value={o.watching} />
            </b>
          </li>
          <li className="panel">
            <small>사람 기다림</small>
            <b>
              <Tick value={o.waiting} />
            </b>
          </li>
          <li className="panel">
            <small>자동화</small>
            <b>
              {o.automations.enabled} / {o.automations.total}
            </b>
          </li>
        </ul>
      )}
      {rooms && <ProjectRoomsPanel projectId={projectId} />}
    </>
  );
}

/** 프로젝트의 작업 (보관하지 않은 것 먼저). 새 작업은 작업 화면에서 이 프로젝트를 골라 만든다 */
export function ProjectRoomsPanel({ projectId }: { projectId: string }) {
  const rooms = useRooms();
  const list = rooms.data?.items.filter((r) => r.projectId === projectId) ?? null;
  const open = list?.filter((r) => !r.archived) ?? [];
  return (
    <section className="stack" aria-label="작업">
      <header className="row">
        <b>작업 {list ? open.length : ''}</b>
        <Link className="ghost small" href={ROOMS_HREF}>
          작업 만들기
        </Link>
      </header>
      {rooms.error && <p className="error">{rooms.error}</p>}
      {list === null ? (
        !rooms.error && <p className="label-mono loading">불러오는 중…</p>
      ) : open.length === 0 ? (
        <p className="rows-empty">작업 없음 · Moda 에이전트가 필요할 때 열어요</p>
      ) : (
        <ul className="room-cards">
          {open.map((r) => (
            <RoomCard
              key={r.id}
              room={r}
              href={`${ROOMS_HREF}/${r.id}`}
              sub={r.openedBy === 'agent' ? 'Moda 에이전트가 엶' : null}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
