'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useLiveValue } from '../../../_lib/use-live';
import { useProjectActivity } from '../../../_task/live';
import type { BrowserSiteList } from '../../../_task/types';
import { Icon } from '../../../_ui/Icon';
import { ROOM_KIND_LABELS } from '../../../_workshop/labels';
import { useRoomBoard } from '../../../_workshop/live';
import type { Room } from '../../../_workshop/types';
import { PROJECTS_HREF, ROOMS_HREF } from '../../menu';
import { type CreateRoomBody, RoomForm } from '../../rooms/RoomForm';
import { ProjectApiCard } from './ProjectApiCard';
import { ProjectAutomationLines } from './ProjectAutomationLines';
import { ProjectDriveBox } from './ProjectDriveBox';
import { ProjectRoomCard } from './ProjectRoomCard';
import { ProjectRunBox } from './ProjectRunBox';
import '../../../_workshop/work.css';
import './project-work.css';

/** 흐름의 차례 (결과를 다음 작업에 넘기는 방향) */
const FLOW: readonly Room['kind'][] = ['browser', 'design', 'code', 'video'];

// 프로젝트의 작업 탭 (2026-12-09 프로젝트 화면): 흐름 칩(브라우저 → 디자인 → 코드 → 영상), 작업마다 카드(상태 · 미리 보기),
// 바깥 연결(API) 카드 · "+ 작업 더하기", 아래 자동화 줄. 작업은 workshop(api/rooms/board), 지금 하는 일은 task(activity)가 읽는다
export function ProjectWorkPanel({
  projectId,
  projectName,
  hasRepo,
  open,
}: {
  projectId: string;
  projectName: string;
  hasRepo: boolean;
  open: boolean;
}) {
  const router = useRouter();
  const board = useRoomBoard(projectId);
  const activity = useProjectActivity(projectId);
  const save = useAction();
  const [making, setMaking] = useState<Room['kind'] | 'pick' | null>(null);
  const sites = useLiveValue(
    'browser-sites',
    () => api<BrowserSiteList>('GET', '/api/p/browser-tabs/sites'),
    ['plugin.browser_tabs.*', 'platform.plugin.changed'],
  );
  const b = board.data;
  const live = new Map((activity.data?.rooms ?? []).map((r) => [r.roomId, r]));
  const rooms = FLOW.flatMap((k) => b?.lanes.find((l) => l.kind === k)?.rooms ?? []);
  const has = new Set(rooms.map((r) => r.kind));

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

  return (
    <section className="stack" aria-label="작업">
      <div className="flow-line">
        <ol className="flow-chips" aria-label="흐름">
          {FLOW.map((k, i) => (
            <li key={k} className={has.has(k) ? 'flow-chip on' : 'flow-chip'}>
              {i > 0 && <span aria-hidden="true">→</span>}
              {ROOM_KIND_LABELS[k]}
            </li>
          ))}
        </ol>
        <small>Moda가 결과를 다음 작업에 넘겨요</small>
      </div>
      {board.error && <p className="error">{board.error}</p>}
      {activity.error && <p className="error">{activity.error}</p>}
      {making && making !== 'pick' && (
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
        <ul className="room-cards">
          {rooms.map((r) => (
            <li key={r.id}>
              <ProjectRoomCard
                href={`${PROJECTS_HREF}/${projectId}?room=${r.id}`}
                room={r}
                activity={live.get(r.id) ?? null}
                outputs={b.outputs.filter((o) => o.roomId === r.id)}
              />
            </li>
          ))}
          <li>
            <ProjectApiCard projectId={projectId} />
          </li>
          {open && (
            <li>
              {making === 'pick' ? (
                <div className="room-card add picking">
                  <b>어떤 작업?</b>
                  {FLOW.filter((k) => k !== 'code' || hasRepo).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="ghost small"
                      onClick={() => setMaking(k)}
                    >
                      {ROOM_KIND_LABELS[k]}
                    </button>
                  ))}
                  <button type="button" className="ghost small" onClick={() => setMaking(null)}>
                    닫기
                  </button>
                </div>
              ) : (
                <button type="button" className="room-card add" onClick={() => setMaking('pick')}>
                  <Icon name="plus" />
                  작업 더하기
                </button>
              )}
            </li>
          )}
        </ul>
      )}
      <ProjectRunBox projectId={projectId} open={open} />
      <ProjectAutomationLines projectId={projectId} />
      <ProjectDriveBox projectId={projectId} projectName={projectName} open={open} />
      {!hasRepo && (
        <p className="note">
          코드 작업은 저장소를 이은 프로젝트에서 열어요 · <Link href={`?tab=setup`}>설정</Link>
        </p>
      )}
    </section>
  );
}
