'use client';

import Link from 'next/link';
import { useProjects } from '../../_task/live';
import { Icon } from '../../_ui/Icon';
import { ROOM_KIND_LABELS } from '../../_workshop/labels';
import { useRooms } from '../../_workshop/live';
import type { Room } from '../../_workshop/types';
import { PROJECTS_HREF } from '../menu';

/** 카드에 보이는 작업 종류의 차례 (흐름: 브라우저 → 디자인 → 코드 → 영상) */
const FLOW: readonly Room['kind'][] = ['browser', 'design', 'code', 'video'];

// 첫 화면의 프로젝트 카드 (2026-12-09): 이름과 그 프로젝트에 연 작업의 종류("디자인 · 코드 · 영상"). 끝에 "+ 새 프로젝트"
export function HomeProjects() {
  const projects = useProjects();
  const rooms = useRooms();
  const kinds = new Map<string, Set<string>>();
  for (const r of rooms.data?.items ?? []) {
    if (!r.projectId || r.archived) continue;
    kinds.set(r.projectId, (kinds.get(r.projectId) ?? new Set()).add(r.kind));
  }
  const list = (projects.data?.items ?? []).filter((p) => !p.archivedAt);

  return (
    <section className="home-section" aria-labelledby="home-projects-title">
      <header className="home-section-head">
        <h2 id="home-projects-title">프로젝트</h2>
        <Link href={PROJECTS_HREF}>모두 보기</Link>
      </header>
      {projects.error && <p className="error">{projects.error}</p>}
      <ul className="home-projects">
        {list.map((p) => {
          const lanes = FLOW.filter((k) => kinds.get(p.id)?.has(k)).map((k) => ROOM_KIND_LABELS[k]);
          return (
            <li key={p.id}>
              <Link href={`${PROJECTS_HREF}/${p.id}`} className="home-project">
                <b className="clamp-1">{p.name}</b>
                <small>{lanes.length > 0 ? lanes.join(' · ') : '작업 없음'}</small>
              </Link>
            </li>
          );
        })}
        <li>
          <Link href={PROJECTS_HREF} className="home-project add">
            <Icon name="plus" />새 프로젝트
          </Link>
        </li>
      </ul>
    </section>
  );
}
