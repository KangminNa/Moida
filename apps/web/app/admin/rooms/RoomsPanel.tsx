'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { useProjects } from '../../_task/live';
import type { BrowserSiteList } from '../../_task/types';
import { ROOM_KIND_LABELS } from '../../_workshop/labels';
import { useRooms } from '../../_workshop/live';
import { RoomCard } from '../../_workshop/RoomCard';
import type { Room } from '../../_workshop/types';
import { ROOMS_HREF } from '../menu';
import { type CreateRoomBody, RoomForm } from './RoomForm';

/** 새 작업의 종류 고르기 (F안): 종류마다 한 줄 설명 */
const KIND_PICKS: readonly { kind: Room['kind']; note: string }[] = [
  { kind: 'design', note: '글 · 카드뉴스 · Penpot · 시안을 버전으로' },
  { kind: 'code', note: '저장소 프로젝트의 일감 · PR과 미리 보기를 버전으로' },
  { kind: 'browser', note: '서버 브라우저의 사이트 하나를 다루는 대화' },
  { kind: 'video', note: 'ffmpeg로 만든 영상(mp4)을 버전으로' },
];

// 작업 목록 (docs/작업장.md 12.8, F안): 독 › 내 작업 › 작업. 프로젝트 칩으로 거르고, 카드를 누르면 작업 하나.
// "작업 만들기"는 종류부터 고른다. 보관한 작업은 아래에 따로 둔다
export function RoomsPanel() {
  const router = useRouter();
  const rooms = useRooms();
  const projects = useProjects();
  const save = useAction();
  const [making, setMaking] = useState<Room['kind'] | null>(null);
  const [picking, setPicking] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const list = rooms.data?.items ?? null;
  const live = (projects.data?.items ?? []).filter((p) => p.archivedAt === null);
  // 서버 브라우저가 꺼져 있으면 패키지 경로가 없다 (404): 사이트 고르기 없이 만든다
  const sites = useLiveValue(
    'browser-sites',
    () => api<BrowserSiteList>('GET', '/api/p/browser-tabs/sites'),
    ['plugin.browser_tabs.*', 'platform.plugin.changed'],
  );
  const projectName = new Map((projects.data?.items ?? []).map((p) => [p.id, p.name]));

  async function create(body: CreateRoomBody): Promise<boolean> {
    const made = await save.run('create', () => api<Room>('POST', '/api/rooms', body), {
      done: '작업 만듦',
      reload: rooms.reload,
    });
    if (!made?.ok) return false;
    setMaking(null);
    router.push(`${ROOMS_HREF}/${made.data.id}`);
    return true;
  }

  const shown = list?.filter((r) => projectId === null || r.projectId === projectId) ?? [];
  const open = shown.filter((r) => !r.archived);
  const archived = shown.filter((r) => r.archived);
  const used = live.filter((p) => list?.some((r) => r.projectId === p.id));
  const card = (r: Room) => (
    <RoomCard
      key={r.id}
      room={r}
      href={`${ROOMS_HREF}/${r.id}`}
      sub={r.projectId ? (projectName.get(r.projectId) ?? null) : null}
    />
  );

  return (
    <>
      <header className="page-head">
        <div>
          <h1>작업</h1>
          <p>{list ? `작업 ${open.length}개` : '사람과 에이전트가 결과물을 버전으로 쌓는 곳'}</p>
        </div>
        {!making && (
          <button
            type="button"
            className="cta small"
            aria-expanded={picking}
            onClick={() => setPicking((on) => !on)}
          >
            작업 만들기
          </button>
        )}
      </header>
      {picking && !making && (
        <fieldset className="kind-picks" aria-label="새 작업의 종류">
          {KIND_PICKS.map((k) => (
            <button
              key={k.kind}
              type="button"
              className="kind-pick"
              onClick={() => {
                setPicking(false);
                setMaking(k.kind);
              }}
            >
              <b>{ROOM_KIND_LABELS[k.kind]}</b>
              <small>{k.note}</small>
            </button>
          ))}
        </fieldset>
      )}
      {making && (
        <RoomForm
          kind={making}
          projects={live.map((p) => ({ id: p.id, name: p.name, hasRepo: p.repoId !== null }))}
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
      {used.length > 0 && (
        <nav className="chips" aria-label="프로젝트로 거르기">
          <button
            type="button"
            className="chip"
            aria-pressed={projectId === null}
            onClick={() => setProjectId(null)}
          >
            모두
          </button>
          {used.map((p) => (
            <button
              key={p.id}
              type="button"
              className="chip"
              aria-pressed={projectId === p.id}
              onClick={() => setProjectId(p.id)}
            >
              {p.name}
            </button>
          ))}
        </nav>
      )}
      {rooms.error && <p className="error">{rooms.error}</p>}
      {list === null ? (
        !rooms.error && <p className="label-mono loading">불러오는 중…</p>
      ) : open.length === 0 ? (
        <p className="rows-empty">작업 없음</p>
      ) : (
        <ul className="room-cards" aria-label="작업">
          {open.map(card)}
        </ul>
      )}
      {archived.length > 0 && (
        <details className="stack">
          <summary className="note">보관한 작업 {archived.length}개</summary>
          <ul className="room-cards" aria-label="보관한 작업">
            {archived.map(card)}
          </ul>
        </details>
      )}
    </>
  );
}
